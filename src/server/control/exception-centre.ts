/**
 * The Exception Centre. Events are recorded by the service that sees them; conditions that exist
 * only as current data (a late wave, an overdue hold) are written into the same register by
 * `syncExceptions`, so that each has an owner, a status and a history.
 */
import { EXCEPTION_ACTIVE, SLA_HOURS, holdAge, QUARANTINE } from "../../domain/control";
import { openExceptions } from "../exceptions";
import type { PrismaClient } from "../../generated/prisma/client";
import { actor, audit, fail, needReason, parameter, type Ctx, type Db } from "./core";

interface Meta {
  module: string;
  category: string;
  department: string;
  impact: string;
  action: string;
  zone: string;
}

const m = (module: string, category: string, department: string, zone: string, impact: string, action: string): Meta => ({ module, category, department, zone, impact, action });

export const KINDS: Record<string, Meta> = {
  GATE_DELAY: m("Yard", "Vehicle delay", "Inbound", "Receiving", "Dock time is lost", "Call the carrier or reassign the dock"),
  DOCK_CONFLICT: m("Yard", "Dock conflict", "Inbound", "Receiving", "A vehicle cannot dock as planned", "Move an appointment"),
  RECEIVING_DISCREPANCY: m("Inbound", "Receiving discrepancy", "Inbound", "Receiving", "The delivery does not match its notice", "Verify and record the difference"),
  QC_FAIL: m("Inbound", "Quality failure", "Quality control", "Quarantine", "Goods cannot be used", "Decide the disposition"),
  QUARANTINE_OVERDUE: m("Quarantine", "Quarantine overdue", "Quality control", "Quarantine", "The 24-hour target is exceeded", "Inspect and decide"),
  NO_LOCATION: m("Inbound", "Invalid put-away", "Inbound", "Reserve", "A pallet cannot be stored", "Free or choose a position"),
  PICK_SHORTAGE: m("Picking", "Stock shortage", "Picking", "Pick line", "An order line may ship short", "Count the location"),
  PICK_DAMAGE: m("Picking", "Damage at picking", "Picking", "Pick line", "Replacement stock is needed", "Inspect the held goods"),
  SUPERVISOR_REQUEST: m("Picking", "Picker request", "Picking", "Pick line", "A picker is waiting", "Go to the picker"),
  REPLEN_DELAY: m("Replenishment", "Replenishment delay", "Replenishment", "Pick line", "Picking waits for stock", "Bring the reserve pallet forward"),
  CONVEYOR_FAULT: m("Equipment", "Conveyor failure", "Maintenance", "Pick line", "Conveyor picking stops; carts take over", "Repair and restart"),
  WEIGHT_DISCREPANCY: m("Packing", "Weight discrepancy", "Packing", "Packing", "A carton is held", "Recount and reweigh"),
  QC_REJECT: m("Packing", "Final QC failure", "Packing", "Packing", "A carton is held", "Correct and recheck"),
  KIT_WEIGHT: m("Packing", "Missing kit component", "Packing", "Packing", "A kit is held", "Check the components"),
  ORDER_HELD_BACK: m("Outbound", "Order held back", "Picking", "Pick line", "An order is not in a wave", "Resolve the shortage"),
  STAGING_FULL: m("Outbound", "Staging congestion", "Dispatch", "Staging", "Packed goods have nowhere to go", "Load vehicles"),
  WRONG_STAGING_SCAN: m("Outbound", "Staging error", "Dispatch", "Staging", "A carton may go to the wrong truck", "Verify the position"),
  INCORRECT_LOADING: m("Outbound", "Loading error", "Dispatch", "Dispatch dock", "A carton may go to the wrong truck", "Verify the load"),
  OVERSIZE_ORDER: m("Outbound", "Order exceeds vehicle", "Dispatch", "Dispatch dock", "The order needs splitting", "Plan a second vehicle"),
  WAVE_LATE: m("Outbound", "Late wave", "Dispatch", "Dispatch dock", "Store deliveries are late", "Finish or re-plan the wave"),
  VEHICLE_OVERDUE: m("Outbound", "Vehicle overdue", "Dispatch", "Dispatch dock", "Departure time is missed", "Finish loading and dispatch"),
  FAILED_DELIVERY: m("Delivery", "Failed delivery", "Dispatch", "Dispatch dock", "The store did not receive", "Rebook the delivery"),
  CUSTOMER_REJECTED: m("Returns", "Customer rejection", "Dispatch", "Receiving", "Goods must come back", "Arrange the return"),
  RETURN_UNIDENTIFIED: m("Returns", "Unreadable return", "Inbound", "Receiving", "Goods cannot be recorded", "Identify the product"),
  RETURN_DISCREPANCY: m("Returns", "Return discrepancy", "Quality control", "Quarantine", "Unexpected goods are held", "Investigate with the customer"),
  INTERNAL_DAMAGE: m("Quarantine", "Internal damage", "Inventory control", "Quarantine", "Stock value at risk", "Decide claim and disposal"),
  RMA_OVERDUE: m("RTV", "Overdue supplier claim", "Purchasing", "Vendor returns", "Recovery is delayed", "Chase the supplier"),
  RTV_CAPACITY: m("RTV", "Vendor-return area filling", "Inventory control", "Vendor returns", "The annex may overflow", "Request early collections"),
  COUNT_VARIANCE: m("Inventory control", "Count variance", "Inventory control", "Reserve", "The stock record is wrong", "Investigate and adjust"),
  UNIDENTIFIED_PRODUCT: m("Inventory control", "Unidentified product", "Inventory control", "Reserve", "Unrecorded goods", "Identify and record"),
  EQUIPMENT_DOWN: m("Equipment", "Equipment downtime", "Maintenance", "Warehouse", "Capacity is reduced", "Repair or use the spare"),
  EQUIPMENT_TASK: m("Equipment", "Task blocked by equipment", "Maintenance", "Warehouse", "A task is waiting", "Assign other equipment"),
  QUALITY_HOLD: m("Quarantine", "Goods on hold", "Quality control", "Quarantine", "Goods are not available", "Inspect within 24 hours"),
  LATE_ARRIVAL: m("Yard", "Vehicle delay", "Inbound", "Receiving", "Dock time is lost", "Call the carrier or reassign the dock"),
  REPORTED: m("Yard", "Gate report", "Inbound", "Receiving", "A vehicle needs attention", "Check the visit"),
  SHORT: m("Inbound", "Receiving discrepancy", "Inbound", "Receiving", "Fewer pallets than advised", "Record the difference with the supplier"),
  EXCESS: m("Inbound", "Receiving discrepancy", "Inbound", "Receiving", "More pallets than advised", "Verify before accepting"),
  WRONG_SKU: m("Inbound", "Receiving discrepancy", "Inbound", "Receiving", "The wrong product arrived", "Hold and verify the pallet"),
  WRONG_LPN: m("Inbound", "Invalid put-away", "Inbound", "Reserve", "The wrong pallet was scanned", "Scan the task pallet"),
  WRONG_LOCATION: m("Inbound", "Invalid put-away", "Inbound", "Reserve", "A wrong position was scanned", "Scan the task position"),
  QUARANTINE_FULL: m("Quarantine", "Quarantine full", "Quality control", "Quarantine", "No room for more holds", "Decide open holds"),
  PUTAWAY_WAITING: m("Inbound", "Put-away delay", "Inbound", "Receiving", "Received stock is not yet usable", "Put the pallet away"),
  PICK_EMPTY: m("Replenishment", "Empty pick location", "Replenishment", "Pick line", "Picking has no stock at the position", "Refill the location"),
  LOW_STOCK: m("Inventory", "Below reorder point", "Purchasing", "Reserve", "The product may run out", "Review replenishment from the supplier"),
  LOCATION_BLOCKED: m("Inventory", "Blocked location", "Warehouse", "Reserve", "A position cannot be used", "Move the stock or clear the block"),
  LEDGER_MISMATCH: m("Inventory control", "Ledger mismatch", "Inventory control", "Warehouse", "Balances cannot be trusted", "Stop postings and investigate"),
  WCS_FAILURE: m("WCS", "Device command failure", "Maintenance", "Pick line", "A device did not respond", "Retry or work manually"),
};

const DEFAULT = m("Warehouse", "Other", "Warehouse", "Warehouse", "To be assessed", "Investigate");
export const metaOf = (kind: string) => KINDS[kind] ?? DEFAULT;

export async function slaHours(db: Db, severity: string) {
  const fallback = SLA_HOURS[severity as keyof typeof SLA_HOURS] ?? SLA_HOURS.warning;
  return parameter(db, `slaHours_${severity}`, fallback);
}

interface Condition {
  kind: string;
  entity: string;
  severity: "critical" | "high" | "warning";
  href: string;
  detail: string;
  since: Date;
  /** Entity of the record this one follows from. */
  parent?: { kind: string; entity: string };
}

/** Conditions that follow from current data alone. */
export async function conditions(db: Db, now: Date): Promise<Condition[]> {
  const hours = await parameter(db, "quarantineTargetHours", QUARANTINE.targetHours);
  const [holds, waves, trips, visits, claims, waiting, staging, downtime] = await Promise.all([
    db.qualityHold.findMany({ where: { closedAt: null } }),
    db.wave.findMany({ where: { stage: { in: ["RELEASED", "PAUSED"] }, departBy: { lt: now } }, include: { orders: { where: { dispatchedAt: null, stage: { not: "CANCELLED" } } } } }),
    db.shipment.findMany({ where: { departedAt: null, waveCode: { not: null }, plannedDepartureAt: { lt: now } } }),
    db.vehicleVisit.findMany({ where: { departedAt: null, dockCode: null, gateInAt: { lt: new Date(now.getTime() - 60 * 60_000) } } }),
    db.supplierClaim.findMany({ where: { status: { in: ["AWAITING_RESPONSE", "AWAITING_COLLECTION", "AWAITING_CREDIT", "PARTIALLY_RESOLVED"] } } }),
    db.allocation.findMany({ where: { status: "OPEN", method: { in: ["UNIT", "CARTON"] }, location: { type: { notIn: ["PICK_FACE", "CARTON_LANE"] } }, line: { outboundOrder: { releasedAt: { not: null } } } }, include: { sku: true } }),
    db.location.count({ where: { type: "OUTBOUND_STAGING", balances: { some: {} } } }),
    db.equipmentDowntime.findMany({ where: { endedAt: null, category: "FAILURE" } }),
  ]);
  const machines = await db.equipment.findMany();
  const out: Condition[] = [];
  for (const h of holds) {
    if (holdAge(h.openedAt, now).hours <= hours) {
      // An inbound failure already has its own record.
      if (h.origin !== "INBOUND_QC") out.push({ kind: "QUALITY_HOLD", entity: `QH-${String(h.id).padStart(4, "0")}`, severity: "warning", href: `/returns/quarantine?hold=${h.id}`, detail: `${h.quantity} × ${h.skuCode} on hold: ${h.reason}`, since: h.openedAt });
      continue;
    }
    out.push({ kind: "QUARANTINE_OVERDUE", entity: `QH-${String(h.id).padStart(4, "0")}`, severity: "critical", href: `/returns/quarantine?hold=${h.id}`, detail: `${h.quantity} × ${h.skuCode} held for more than ${hours} h.`, since: new Date(h.openedAt.getTime() + hours * 3_600_000), parent: { kind: "QC_FAIL", entity: h.lpnCode ?? "" } });
  }
  for (const w of waves) {
    if (w.orders.length) out.push({ kind: "WAVE_LATE", entity: w.code, severity: "high", href: "/picking", detail: `${w.orders.length} orders not dispatched.`, since: w.departBy! });
  }
  for (const s of trips) out.push({ kind: "VEHICLE_OVERDUE", entity: s.shipmentNo, severity: "high", href: `/outbound/loading?shipment=${s.shipmentNo}`, detail: "The planned departure time has passed.", since: s.plannedDepartureAt });
  for (const v of visits) out.push({ kind: "GATE_DELAY", entity: v.plateNo, severity: "warning", href: "/yard", detail: "Waiting more than an hour for a dock.", since: v.gateInAt ?? now });
  for (const c of claims) {
    const from = c.respondedAt ?? c.submittedAt ?? c.createdAt;
    if (now.getTime() - from.getTime() > 14 * 86_400_000) out.push({ kind: "RMA_OVERDUE", entity: c.code, severity: "high", href: `/returns/rma/${c.code}`, detail: "No progress for 14 days.", since: from });
  }
  for (const sku of new Set(waiting.map((a) => a.sku.code))) out.push({ kind: "REPLEN_DELAY", entity: sku, severity: "high", href: "/replenishment/tasks", detail: "Picking is waiting for this product to be brought forward.", since: now });
  if (staging >= 28) out.push({ kind: "STAGING_FULL", entity: "Outbound staging", severity: "high", href: "/outbound/staging", detail: `${staging} of 32 positions are occupied.`, since: now });
  for (const d of downtime) {
    const device = machines.find((e) => e.id === d.equipmentId)!.code;
    out.push({ kind: "EQUIPMENT_DOWN", entity: device, severity: "high", href: `/equipment?device=${device}`, detail: d.reason, since: d.startedAt });
  }
  // The standing stock alerts of the Control Tower, so that each can be owned and closed here.
  for (const alert of await openExceptions(db as PrismaClient, now)) {
    const kind = STOCK_ALERTS[alert.id.split("-")[0]];
    if (kind) out.push({ kind, entity: alert.entity, severity: alert.severity, href: alert.href, detail: `${alert.title}. ${alert.action}.`, since: now });
  }
  return out;
}

/** Alert identifier prefix in `openExceptions` to the kind recorded here. */
const STOCK_ALERTS: Record<string, string> = { putaway: "PUTAWAY_WAITING", pick: "PICK_EMPTY", low: "LOW_STOCK", blocked: "LOCATION_BLOCKED", ledger: "LEDGER_MISMATCH" };

const DERIVED = [...Object.values(STOCK_ALERTS), "QUALITY_HOLD", "QUARANTINE_OVERDUE", "WAVE_LATE", "VEHICLE_OVERDUE", "GATE_DELAY", "RMA_OVERDUE", "REPLEN_DELAY", "STAGING_FULL", "EQUIPMENT_DOWN"];

/** Records new conditions, closes those that have gone and completes the fields of new events. */
export async function syncExceptions(db: Db, now: Date) {
  // A held inbound pallet without a failure record gets one, once.
  for (const h of await db.qualityHold.findMany({ where: { closedAt: null, status: "OPEN", origin: "INBOUND_QC" } })) {
    if (!h.lpnCode || (await db.opsException.count({ where: { kind: "QC_FAIL", entity: h.lpnCode } }))) continue;
    await db.opsException.create({ data: { kind: "QC_FAIL", entity: h.lpnCode, severity: "critical", href: `/returns/quarantine?hold=${h.id}`, detail: `${h.quantity} × ${h.skuCode} held: ${h.reason}`, openedAt: h.openedAt } });
  }
  const current = await conditions(db, now);
  const active = await db.opsException.findMany({ where: { resolvedAt: null } });
  const key = (kind: string, entity: string) => `${kind}|${entity}`;
  const present = new Set(current.map((c) => key(c.kind, c.entity)));
  for (const c of current) {
    if (active.some((a) => a.kind === c.kind && a.entity === c.entity)) continue;
    const parent = c.parent ? await db.opsException.findFirst({ where: { ...c.parent, resolvedAt: null } }) : null;
    await db.opsException.create({ data: { kind: c.kind, entity: c.entity, severity: c.severity, href: c.href, detail: c.detail, openedAt: c.since > now ? now : c.since, parentId: parent?.id } });
  }
  for (const a of active) {
    if (DERIVED.includes(a.kind) && !present.has(key(a.kind, a.entity))) {
      await db.opsException.update({ where: { id: a.id }, data: { resolvedAt: now, status: "RESOLVED", resolution: "The condition cleared." } });
    }
  }
  for (const e of await db.opsException.findMany({ where: { sourceModule: null } })) {
    const meta = metaOf(e.kind);
    const due = new Date(e.openedAt.getTime() + (await slaHours(db, e.severity)) * 3_600_000);
    await db.opsException.update({
      where: { id: e.id },
      data: {
        sourceModule: meta.module, category: meta.category, department: meta.department, impact: meta.impact, action: e.action ?? meta.action, dueAt: e.dueAt ?? due,
        ...(e.resolvedAt && EXCEPTION_ACTIVE.includes(e.status) ? { status: "RESOLVED" } : {}),
      },
    });
  }
}

const find = async (db: Db, id: number) => (await db.opsException.findUnique({ where: { id } })) ?? fail("NOT_FOUND", "There is no such exception.");

export async function assignException(ctx: Ctx, id: number, ownerId: number) {
  const user = await actor(ctx, "exception.manage");
  const e = await find(ctx.db, id);
  if (e.resolvedAt) fail("STATE", "The exception is resolved; reopen it first.");
  const owner = (await ctx.db.user.findUnique({ where: { id: ownerId } })) ?? fail("NOT_FOUND", "There is no such person.");
  await ctx.db.opsException.update({ where: { id }, data: { ownerId, status: "ASSIGNED" } });
  await audit(ctx.db, user, ctx.at, { action: "EXCEPTION_ASSIGN", entityType: "Exception", entityId: `EX-${id}`, fromState: e.status, toState: "Assigned", detail: owner.name });
}

export async function updateException(ctx: Ctx, id: number, input: { status: "INVESTIGATING" | "AWAITING_ACTION" | "AWAITING_EXTERNAL"; note?: string; rootCause?: string }) {
  const user = await actor(ctx, "exception.manage");
  const e = await find(ctx.db, id);
  if (e.resolvedAt) fail("STATE", "The exception is resolved; reopen it first.");
  if (!["INVESTIGATING", "AWAITING_ACTION", "AWAITING_EXTERNAL"].includes(input.status)) fail("STATE", "Choose a working status.");
  const note = input.note?.trim();
  await ctx.db.opsException.update({
    where: { id },
    data: { status: input.status, ownerId: e.ownerId ?? ctx.userId, rootCause: input.rootCause?.trim() || e.rootCause, notes: note ? [e.notes, note].filter(Boolean).join("\n") : e.notes },
  });
  await audit(ctx.db, user, ctx.at, { action: "EXCEPTION_UPDATE", entityType: "Exception", entityId: `EX-${id}`, fromState: e.status, toState: input.status, reason: note });
}

/** Whether what the exception reports is still the case. */
export async function stillTrue(db: Db, e: { kind: string; entity: string }, now: Date) {
  if (DERIVED.includes(e.kind)) return (await conditions(db, now)).some((c) => c.kind === e.kind && c.entity === e.entity);
  if (e.kind === "QC_FAIL") return (await db.qualityHold.count({ where: { lpnCode: e.entity, closedAt: null } })) > 0;
  if (e.kind === "COUNT_VARIANCE") return (await db.cycleCount.count({ where: { countNo: e.entity, stage: { in: ["SUBMITTED", "RECOUNT"] } } })) > 0;
  if (e.kind === "INTERNAL_DAMAGE") return (await db.qualityHold.count({ where: { id: Number(e.entity.slice(3)) || 0, closedAt: null } })) > 0;
  return false;
}

/** Resolution needs the condition to be gone, or the warehouse manager's authorisation. */
export async function resolveOps(ctx: Ctx, id: number, input: { resolution: string; rootCause?: string; authorised?: boolean }) {
  const user = await actor(ctx, "exception.manage");
  const resolution = needReason(input.resolution);
  const e = await find(ctx.db, id);
  if (e.resolvedAt) fail("STATE", "It is already resolved.");
  if (await stillTrue(ctx.db, e, ctx.at)) {
    if (!input.authorised || user.role !== "WAREHOUSE_MANAGER") fail("CONDITION_OPEN", "The condition is still there. Deal with it, or have the warehouse manager authorise closing it.");
  }
  await ctx.db.opsException.update({ where: { id }, data: { resolvedAt: ctx.at, status: "RESOLVED", resolution, evidence: resolution, rootCause: input.rootCause?.trim() || e.rootCause } });
  await audit(ctx.db, user, ctx.at, { action: "EXCEPTION_RESOLVE", entityType: "Exception", entityId: `EX-${id}`, fromState: e.status, toState: "Resolved", reason: resolution, detail: input.authorised ? "Authorised override" : undefined });
}

export async function advanceException(ctx: Ctx, id: number, to: "VERIFIED" | "CLOSED" | "REOPENED", note?: string) {
  const user = await actor(ctx, "exception.manage");
  const e = await find(ctx.db, id);
  const allowed = { VERIFIED: ["RESOLVED"], CLOSED: ["VERIFIED"], REOPENED: ["RESOLVED", "VERIFIED", "CLOSED"] }[to];
  if (!allowed?.includes(e.status)) fail("STATE", `An exception that is ${e.status.toLowerCase()} cannot become ${to.toLowerCase()}.`);
  if (to === "REOPENED") {
    needReason(note);
    if (await ctx.db.opsException.count({ where: { kind: e.kind, entity: e.entity, resolvedAt: null } })) fail("DUPLICATE", "A newer exception for this record is already open.");
  }
  await ctx.db.opsException.update({
    where: { id },
    data: to === "REOPENED" ? { status: to, resolvedAt: null, verifiedAt: null, closedAt: null, occurrences: { increment: 1 } } : to === "VERIFIED" ? { status: to, verifiedAt: ctx.at } : { status: to, closedAt: ctx.at },
  });
  await audit(ctx.db, user, ctx.at, { action: `EXCEPTION_${to}`, entityType: "Exception", entityId: `EX-${id}`, fromState: e.status, toState: to, reason: note });
}
