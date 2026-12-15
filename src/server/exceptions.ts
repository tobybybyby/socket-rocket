/**
 * Open exceptions, derived from current data. Nothing is stored or invented here:
 * each alert disappears as soon as the data that causes it changes.
 */
import type { Alert } from "../components/page-parts";
import { words } from "../domain/labels";
import type { PrismaClient } from "../generated/prisma/client";
import { metaOf } from "./control/exception-centre";
import { verifyLedger } from "./ledger";

/** Who looks after each recorded event; anything not listed is an inbound event. */
const DEPARTMENTS: Record<string, string> = {
  PICK_SHORTAGE: "Picking", PICK_DAMAGE: "Picking", SUPERVISOR_REQUEST: "Picking", CONVEYOR_FAULT: "Picking", ORDER_HELD_BACK: "Picking",
  WEIGHT_DISCREPANCY: "Packing", QC_REJECT: "Packing", KIT_WEIGHT: "Packing",
  WRONG_STAGING_SCAN: "Dispatch", OVERSIZE_ORDER: "Dispatch", INCORRECT_LOADING: "Dispatch", FAILED_DELIVERY: "Dispatch", CUSTOMER_REJECTED: "Dispatch",
};

/** Assumption A-15: a received pallet should be put away within an hour. */
export const PUTAWAY_LIMIT_MINUTES = 60;

export function elapsed(from: Date, now: Date) {
  const minutes = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.floor(minutes / 1440)} d`;
}

export async function openExceptions(db: PrismaClient, now = new Date()): Promise<Alert[]> {
  const [holds, waiting, blocked, skus, onHand, ledger] = await Promise.all([
    db.qualityHold.findMany({ where: { closedAt: null }, orderBy: { openedAt: "asc" } }),
    db.inventoryBalance.findMany({
      where: { status: "AWAITING_PUTAWAY" },
      include: { lpn: true, location: true },
    }),
    db.location.findMany({ where: { blocked: true }, include: { balances: true } }),
    db.sku.findMany({ where: { active: true }, include: { homeLocations: { include: { balances: true } } } }),
    db.inventoryBalance.groupBy({ by: ["skuId"], where: { status: "AVAILABLE" }, _sum: { quantity: true } }),
    verifyLedger(db),
  ]);
  const recorded = await db.opsException.findMany({ where: { resolvedAt: null }, orderBy: { openedAt: "asc" } });
  const received = await db.inventoryTransaction.findMany({
    where: { toStatus: "AWAITING_PUTAWAY", toLpnId: { in: waiting.flatMap((w) => (w.lpnId ? [w.lpnId] : [])) } },
  });

  const alerts: Alert[] = [];
  if (ledger.mismatches.length) {
    alerts.push({
      id: "ledger", severity: "critical", title: `${ledger.mismatches.length} stock balances differ from the ledger`,
      entity: "Ledger check", href: "/settings", department: "Inventory control", since: null, action: "Stop postings and investigate",
    });
  }
  for (const h of holds) {
    alerts.push({
      id: `hold-${h.id}`, severity: "critical", title: h.condition === "DAMAGED" ? "Damaged goods on hold" : "Goods on quality hold",
      entity: h.lpnCode ?? h.skuCode, href: `/returns/quarantine?hold=${h.id}`,
      department: "Quality control", since: elapsed(h.openedAt, now), action: "Inspect and decide: release or return to vendor",
    });
  }
  for (const w of waiting) {
    const at = received.find((r) => r.toLpnId === w.lpnId)?.occurredAt;
    if (!at || now.getTime() - at.getTime() < PUTAWAY_LIMIT_MINUTES * 60_000) continue;
    alerts.push({
      id: `putaway-${w.id}`, severity: "high", title: "Pallet waiting for put-away",
      entity: w.lpn?.code ?? w.location.code, href: w.lpn ? `/journey?q=${w.lpn.code}` : `/locations/${w.location.code}`,
      department: "Inbound", since: elapsed(at, now), action: `Put away from ${w.location.code}`,
    });
  }
  for (const sku of skus) {
    const empty = sku.homeLocations.filter((l) => l.balances.length === 0);
    if (empty.length) {
      alerts.push({
        id: `pick-${sku.id}`, severity: "high", title: `${empty.length} empty pick location${empty.length > 1 ? "s" : ""}`,
        entity: sku.code, href: `/products/${sku.code}`, department: "Replenishment", since: null, action: `Refill ${empty[0].code}`,
      });
    }
  }
  for (const l of blocked) {
    alerts.push({
      id: `blocked-${l.id}`, severity: l.balances.length ? "high" : "warning",
      title: l.maintenance ? "Location under maintenance" : "Location blocked", entity: l.code, href: `/locations/${l.code}`,
      department: "Warehouse", since: null, action: l.balances.length ? "Move the stock held there" : (l.blockReason ?? "Review"),
    });
  }
  for (const sku of skus) {
    const available = onHand.find((o) => o.skuId === sku.id)?._sum.quantity ?? 0;
    if (sku.reorderPointQty !== null && available < sku.reorderPointQty) {
      alerts.push({
        id: `low-${sku.id}`, severity: "warning", title: available === 0 ? "Out of stock" : "Below reorder point",
        entity: sku.code, href: `/products/${sku.code}`, department: "Purchasing", since: null, action: "Review replenishment from supplier",
      });
    }
  }
  // Events recorded when they happened. A quality failure already shows as its hold.
  for (const e of recorded) {
    // Conditions the register records from current data are already listed above or below.
    if (["QC_FAIL", "QUARANTINE_OVERDUE", "WAVE_LATE", "VEHICLE_OVERDUE", "REPLEN_DELAY", "STAGING_FULL", "PUTAWAY_WAITING", "PICK_EMPTY", "LOW_STOCK", "LOCATION_BLOCKED", "LEDGER_MISMATCH", "QUALITY_HOLD"].includes(e.kind)) continue;
    alerts.push({
      id: `ops-${e.id}`, severity: e.severity as Alert["severity"], title: words(e.kind), entity: e.entity, href: e.href,
      department: DEPARTMENTS[e.kind] ?? e.department ?? metaOf(e.kind).department, since: elapsed(e.openedAt, now), action: e.detail,
    });
  }
  // Derived from the outbound records; each appears once and clears with its cause.
  const [waves, trips, stagingUsed, waiting2] = await Promise.all([
    db.wave.findMany({ where: { stage: { in: ["RELEASED", "PAUSED"] }, departBy: { lt: now } }, include: { orders: { where: { dispatchedAt: null, stage: { not: "CANCELLED" } }, select: { id: true } } } }),
    db.shipment.findMany({ where: { departedAt: null, waveCode: { not: null }, plannedDepartureAt: { lt: now } } }),
    db.location.count({ where: { type: "OUTBOUND_STAGING", balances: { some: {} } } }),
    db.allocation.findMany({ where: { status: "OPEN", method: { in: ["UNIT", "CARTON"] }, location: { type: { notIn: ["PICK_FACE", "CARTON_LANE"] } }, line: { outboundOrder: { releasedAt: { not: null } } } }, include: { sku: true } }),
  ]);
  for (const w of waves) {
    if (w.orders.length) alerts.push({ id: `wave-${w.id}`, severity: "high", title: "Wave is late", entity: w.code, href: "/picking", department: "Picking", since: elapsed(w.departBy!, now), action: `${w.orders.length} orders not dispatched` });
  }
  for (const s of trips) {
    alerts.push({ id: `trip-${s.id}`, severity: "high", title: "Vehicle overdue", entity: s.shipmentNo, href: `/outbound/loading?shipment=${s.shipmentNo}`, department: "Dispatch", since: elapsed(s.plannedDepartureAt, now), action: "Finish loading and dispatch" });
  }
  if (stagingUsed >= 28) alerts.push({ id: "staging-full", severity: "high", title: "Outbound staging congested", entity: `${stagingUsed} of 32`, href: "/outbound/staging", department: "Dispatch", since: null, action: "Load vehicles to free positions" });
  for (const code of new Set(waiting2.map((a) => a.sku.code))) {
    alerts.push({ id: `short-face-${code}`, severity: "high", title: "Picking waits for replenishment", entity: code, href: "/replenishment/tasks", department: "Replenishment", since: null, action: "Bring a reserve pallet forward" });
  }
  const rank = { critical: 0, high: 1, warning: 2 };
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
