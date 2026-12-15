/**
 * Drill-down, search, Follow Product and historical replay for the digital twin. All read-only.
 */
import { bucketOf } from "../../domain/inventory";
import { can, type RoleCode } from "../../domain/rbac";
import { anchorOf } from "../../domain/spatial";
import type { LocationState } from "../../domain/twin";
import { stateFrom, type ReplayEvent } from "../../domain/replay";
import { categoryOf, type EventCategory } from "../../domain/events";

export type { ReplayEvent };
export { stateFrom };
import type { PrismaClient } from "../../generated/prisma/client";
import { journey } from "../journey";
import { seesNames } from "./snapshot";

export interface LocationDetail {
  code: string;
  type: string;
  blocked: string | null;
  stock: {
    lpn: string | null; sku: string; name: string; family: string; supplier: string | null; lot: string; receivedAt: string; ageDays: number;
    quantity: number; uom: string; bucket: string; status: string; condition: string; velocity: string | null; weightKg: number;
  }[];
  totals: { physical: number; available: number; allocated: number; held: number; uom: string }[];
  last: { id: number; type: string; at: string; by: string | null } | null;
  tasks: { label: string; status: string }[];
  exceptions: { title: string; href: string }[];
  actions: { label: string; href: string }[];
  countable: boolean;
}

export async function locationDetail(db: PrismaClient, code: string, viewer: { role: RoleCode }, now: Date): Promise<LocationDetail | null> {
  const location = await db.location.findUnique({
    where: { code },
    include: { balances: { include: { lot: true, lpn: true, sku: { include: { supplier: true } } } } },
  });
  if (!location || location.type === "VIRTUAL") return null;
  const rows = location.balances.filter((b) => b.quantity > 0);
  const lpns = rows.flatMap((b) => (b.lpn ? [b.lpn.code] : []));
  const [holds, allocations, last, tasks, exceptions] = await Promise.all([
    db.qualityHold.findMany({ where: { closedAt: null, lpnCode: { in: lpns } } }),
    db.allocation.findMany({ where: { locationId: location.id, status: "OPEN" } }),
    db.inventoryTransaction.findFirst({ where: { OR: [{ fromLocationId: location.id }, { toLocationId: location.id }] }, include: { operator: true }, orderBy: [{ occurredAt: "desc" }, { id: "desc" }] }),
    db.task.findMany({ where: { status: { notIn: ["DONE", "CANCELLED"] }, OR: [{ fromCode: code }, { toCode: code }, { lpnCode: { in: lpns } }] } }),
    db.opsException.findMany({ where: { resolvedAt: null, entity: { in: [code, ...lpns] } } }),
  ]);
  const totals = new Map<string, LocationDetail["totals"][number]>();
  const stock = rows.map((b) => {
    const hold = holds.find((h) => h.lpnCode === b.lpn?.code);
    const bucket = bucketOf(b.status, hold?.condition);
    const reserved = allocations.filter((a) => a.skuId === b.skuId && a.lotId === b.lotId && a.lpnId === b.lpnId).reduce((n, a) => n + a.quantity - a.pickedQty, 0);
    const t = totals.get(b.sku.baseUom) ?? { physical: 0, available: 0, allocated: 0, held: 0, uom: b.sku.baseUom };
    totals.set(b.sku.baseUom, t);
    t.physical += b.quantity;
    if (bucket === "Available") {
      t.available += b.quantity - reserved;
      t.allocated += reserved;
    } else if (bucket === "Allocated") t.allocated += b.quantity;
    else if (bucket === "Quarantined" || bucket === "Damaged") t.held += b.quantity;
    return {
      lpn: b.lpn?.code ?? null, sku: b.sku.code, name: b.sku.name, family: b.sku.family, supplier: b.sku.supplier?.name ?? null,
      lot: b.lot.lotNo, receivedAt: b.lot.receivedAt.toISOString(), ageDays: Math.max(0, Math.floor((now.getTime() - b.lot.receivedAt.getTime()) / 86_400_000)),
      quantity: b.quantity, uom: b.sku.baseUom, bucket, status: b.status, condition: hold ? hold.condition : "GOOD",
      velocity: b.sku.velocityClass, weightKg: Math.round(b.quantity * b.sku.unitWeightKg),
    };
  });

  const q = encodeURIComponent;
  const actions: LocationDetail["actions"] = [{ label: "View inventory record", href: `/locations/${q(code)}` }];
  const subject = lpns[0] ?? rows[0]?.sku.code;
  if (subject) actions.unshift({ label: "View Product Journey", href: `/journey?q=${q(subject)}` });
  actions.push({ label: "View movement history", href: `/transactions?q=${q(subject ?? code)}` });
  const forward = location.type === "PICK_FACE" || location.type === "CARTON_LANE";
  if (forward && (can(viewer.role, "inventory.replenish") || can(viewer.role, "outbound.supervise"))) actions.push({ label: "Request replenishment", href: "/replenishment/locations" });

  return {
    code, type: location.type,
    blocked: location.blocked ? (location.blockReason ?? "Blocked") : null,
    stock,
    totals: [...totals.values()],
    last: last ? { id: last.id, type: last.type, at: last.occurredAt.toISOString(), by: seesNames(viewer.role) ? last.operator.name : null } : null,
    tasks: tasks.map((t) => ({ label: `${t.type.toLowerCase().replaceAll("_", " ")} ${t.lpnCode ?? t.skuCode ?? ""}`.trim(), status: t.status.toLowerCase().replaceAll("_", " ") })),
    exceptions: exceptions.map((e) => ({ title: e.detail, href: e.href })),
    actions,
    countable: rows.length > 0 && can(viewer.role, "count.manage"),
  };
}

export interface FollowStage {
  at: string;
  type: string;
  from: string;
  to: string;
  quantity: number;
  uom: string;
  lpn: string | null;
  by: string | null;
  sincePreviousMin: number | null;
  status: string | null;
  reference: string | null;
}

export interface FindResult {
  kind: string;
  code: string;
  label: string;
  /** Places that hold it now. */
  locations: string[];
  stages: FollowStage[];
  total: number;
  branches: string[];
  journeyHref: string;
  /** Where the latest record puts it, and what normally follows. */
  progress: { previous: string | null; current: string | null; next: string | null; employee: string | null; equipment: string | null; waitingMin: number | null; stageMin: number | null; quantity: string | null; reference: string | null };
  related: { label: string; href: string }[];
}

const NEXT: Record<string, string> = {
  RECEIPT: "Put-away into reserve storage", PUTAWAY: "Replenishment or full-pallet picking", REPLENISHMENT: "Picking from the pick line", PICK: "Packing", TRANSFER: "Its next task at the new location",
  STAGE: "Loading", LOAD: "Dispatch", SHIP: "Delivery confirmation", CUSTOMER_RETURN: "Inspection", STATUS_CHANGE: "Disposition of the stock",
};
const NO_PROGRESS: FindResult["progress"] = { previous: null, current: null, next: null, employee: null, equipment: null, waitingMin: null, stageMin: null, quantity: null, reference: null };

/** SKU, LPN, lot, document, carton, shipment or order to places and recorded stages. */
export async function follow(db: PrismaClient, q: string, viewer: { role: RoleCode }, now = new Date()): Promise<FindResult | null> {
  const term = q.trim().toUpperCase();
  if (!term) return null;
  const location = await db.location.findUnique({ where: { code: term } });
  if (location) return { kind: "Location", code: term, label: term, locations: [term], stages: [], total: 0, branches: [], journeyHref: `/locations/${term}`, progress: NO_PROGRESS, related: [] };

  let subject = term;
  let extra: string[] = [];
  const unit = await db.handlingUnit.findUnique({ where: { code: term }, include: { order: true, children: true } });
  if (unit) {
    subject = unit.order?.orderNo ?? term;
    extra = [unit.positionCode, ...unit.children.map((c) => c.positionCode)].filter((c): c is string => !!c);
  }
  const found = await journey(db, subject);
  if (!found) {
    return unit ? { kind: "Carton", code: term, label: term, locations: extra, stages: [], total: 0, branches: [], journeyHref: `/orders/${subject}`, progress: NO_PROGRESS, related: [{ label: `Order ${subject}`, href: `/orders/${subject}` }] } : null;
  }
  const balanceWhere =
    found.kind === "LPN" ? { lpn: { code: term } }
      : found.kind === "Lot" ? { lot: { lotNo: term } }
        : found.kind === "SKU" ? { sku: { code: term } }
          : { lot: { lotNo: { in: found.lots.map((l) => l.lotNo) } } };
  const balances = await db.inventoryBalance.findMany({ where: { ...balanceWhere, quantity: { gt: 0 } }, include: { location: true, lpn: true } });
  const names = seesNames(viewer.role);
  const last = found.events.at(-1);
  const before = found.events.at(-2);
  const plates = [...new Set([...found.lpns.map((l) => l.code), ...(found.kind === "LPN" ? [term] : [])])];
  const [task, returns] = await Promise.all([
    db.task.findFirst({ where: { status: { notIn: ["DONE", "CANCELLED"] }, lpnCode: { in: plates.slice(0, 50) } }, orderBy: { id: "desc" } }),
    db.returnOrder.findMany({ where: { orderNo: { in: found.outbound.map((o) => o.orderNo) } } }),
  ]);
  return {
    progress: last ? {
      previous: before ? `${words(before.type)} to ${before.toLocation.code}` : null,
      current: `${words(last.type)} to ${last.toLocation.code}`,
      next: task ? `Open ${words(task.type)} task${task.toCode ? ` to ${task.toCode}` : ""}` : (NEXT[last.type] ?? null),
      employee: names ? last.operator.name : null,
      equipment: task?.equipmentCode ?? null,
      waitingMin: Math.max(0, Math.round((now.getTime() - last.occurredAt.getTime()) / 60_000)),
      stageMin: last.sincePreviousMin,
      quantity: `${last.quantity.toLocaleString("en-GB")} ${last.uom}`,
      reference: last.referenceId,
    } : NO_PROGRESS,
    related: [
      ...found.outbound.slice(0, 8).map((o) => ({ label: `Order ${o.orderNo}${o.shipmentNo ? `, shipment ${o.shipmentNo}` : ""}`, href: `/orders/${o.orderNo}` })),
      ...returns.map((r) => ({ label: `Return ${r.rmaNo} of order ${r.orderNo}`, href: `/returns/case/${r.rmaNo}` })),
    ],
    kind: unit ? "Carton" : found.kind,
    code: term,
    label: found.sku ? `${term} · ${found.sku.name}` : term,
    locations: [...new Set([...balances.map((b) => b.location.code), ...extra])],
    stages: found.events.map((e) => ({
      at: e.occurredAt.toISOString(), type: e.type, from: e.fromLocation.code, to: e.toLocation.code, quantity: e.quantity, uom: e.uom,
      lpn: e.toLpn?.code ?? e.lpn?.code ?? null, by: names ? e.operator.name : null, sincePreviousMin: e.sincePreviousMin,
      status: e.toStatus, reference: e.referenceId,
    })),
    total: found.total,
    // Plates this one was split into, or that the same lot continued on. A carton never becomes the whole pallet again.
    branches: [...new Set([...found.lpns.map((l) => l.code), ...balances.flatMap((b) => (b.lpn ? [b.lpn.code] : []))])].filter((c) => c !== term).slice(0, 30),
    journeyHref: `/journey?q=${encodeURIComponent(subject)}`,
  };
}

export interface Replay {
  from: string;
  to: string;
  /** Stock as it stood at the start, rebuilt from the ledger. */
  start: LocationState[];
  events: ReplayEvent[];
  marks: ReplayMark[];
  /** Vehicle stays at docks, from the dock events. */
  docked: { plate: string; dock: string; from: string; to: string | null }[];
  truncated: boolean;
  note: string;
}

export interface ReplayMark {
  at: string;
  title: string;
  location: string | null;
  category: EventCategory;
}

export const REPLAY_LIMIT = 1500;
export const MARK_LIMIT = 1500;

const words = (t: string) => t.toLowerCase().replaceAll("_", " ");

/**
 * Rebuilds the past from the append-only ledger: everything posted up to the start time is
 * added up, and the movements after it are returned in order. Current balances are not used,
 * and nothing is written.
 */
export async function replay(db: PrismaClient, from: Date, to: Date): Promise<Replay> {
  const include = { fromLocation: true, toLocation: true, sku: true, lpn: true, toLpn: true } as const;
  const [before, during, exceptions, equipment, audit, vehicles] = await Promise.all([
    db.inventoryTransaction.findMany({ where: { occurredAt: { lte: from } }, include }),
    db.inventoryTransaction.findMany({ where: { occurredAt: { gt: from, lte: to } }, include, orderBy: [{ occurredAt: "asc" }, { id: "asc" }], take: REPLAY_LIMIT + 1 }),
    db.opsException.findMany({ where: { openedAt: { gt: from, lte: to } }, orderBy: { openedAt: "asc" } }),
    db.deviceEvent.findMany({ where: { occurredAt: { gt: from, lte: to } }, include: { equipment: true }, orderBy: { occurredAt: "asc" }, take: MARK_LIMIT }),
    db.auditLog.findMany({ where: { occurredAt: { gt: from, lte: to } }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }], take: MARK_LIMIT }),
    db.vehicleVisit.findMany(),
  ]);
  const plate = new Map(vehicles.map((v) => [String(v.id), v.plateNo]));
  const dockEvents = await db.auditLog.findMany({ where: { entityType: "Vehicle", action: { in: ["DOCK_ASSIGN", "DOCK_RELEASE"] }, occurredAt: { lte: to } }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
  const docked: Replay["docked"] = [];
  for (const a of dockEvents) {
    if (a.action === "DOCK_ASSIGN") docked.push({ plate: plate.get(a.entityId) ?? a.entityId, dock: a.detail ?? "a dock", from: a.occurredAt.toISOString(), to: null });
    else {
      const open = [...docked].reverse().find((d) => d.to === null && d.plate === (plate.get(a.entityId) ?? a.entityId));
      if (open) open.to = a.occurredAt.toISOString();
    }
  }
  const movementMarks: ReplayMark[] = during.slice(0, REPLAY_LIMIT).flatMap((t) => {
    const category = categoryOf(t.type);
    return category ? [{ at: t.occurredAt.toISOString(), title: `${words(t.type)} ${t.lpn?.code ?? t.sku.code}: ${t.fromLocation.code} to ${t.toLocation.code}`, location: anchorOf(t.toLocation.code) ? t.toLocation.code : null, category }] : [];
  });
  const events: ReplayEvent[] = during.slice(0, REPLAY_LIMIT).map((t) => ({
    id: t.id, at: t.occurredAt.toISOString(), type: t.type, sku: t.sku.code, lpn: t.toLpn?.code ?? t.lpn?.code ?? null, fromLpn: t.lpn?.code ?? null,
    quantity: t.quantity, uom: t.uom as "pc" | "coil", from: t.fromLocation.code, to: t.toLocation.code,
  }));
  const start = stateFrom(
    before.map((t) => ({
      id: t.id, at: "", type: t.type, sku: t.sku.code, lpn: t.toLpn?.code ?? t.lpn?.code ?? null, fromLpn: t.lpn?.code ?? null,
      quantity: t.quantity, uom: t.uom as "pc" | "coil", from: t.fromLocation.code, to: t.toLocation.code,
    })),
  );
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    start,
    events,
    docked,
    marks: [
      ...movementMarks,
      ...audit.flatMap((a) => {
        const category = categoryOf(a.action);
        if (!category) return [];
        const subject = a.entityType === "Vehicle" ? (plate.get(a.entityId) ?? a.entityId) : a.entityId;
        return [{ at: a.occurredAt.toISOString(), title: `${words(a.action)} · ${subject}${a.detail ? ` · ${a.detail}` : ""}`, location: anchorOf(a.detail ?? "") ? a.detail : null, category }];
      }),
      ...exceptions.map((e) => ({ at: e.openedAt.toISOString(), title: `${words(e.kind)}: ${e.detail}`, location: anchorOf(e.entity) ? e.entity : null, category: "exceptions" as const })),
      ...equipment.map((e) => ({ at: e.occurredAt.toISOString(), title: `${e.equipment.code} ${words(e.type)}`, location: null, category: "faults" as const })),
    ].sort((a, b) => a.at.localeCompare(b.at)),
    truncated: during.length > REPLAY_LIMIT,
    note: "Stock is rebuilt from the ledger. Holds, reservations, vehicle and employee positions before now are not stored as history and are not shown. Movement between known places is drawn, not measured.",
  };
}
