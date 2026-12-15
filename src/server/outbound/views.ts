/** Read models of the outbound screens. Every figure is computed from stored records. */
import type { PrismaClient } from "../../generated/prisma/client";
import { dayStart } from "../../domain/period";
import { forecast, MINUTES, PICK_RATE, PROFILE, productiveHours, STAGING, WAVES } from "../../domain/outbound";
import { atHour, awaitingRefill, dayKey, orderInclude } from "./core";
import { faceLimits, laneLimits, OPEN_TASK } from "./replenishment";
import { availablePickers, workload } from "./waves";

export { stopsOf } from "./dispatch";

const H = 3_600_000;
export const sum = <T>(rows: T[], of: (row: T) => number) => rows.reduce((n, r) => n + of(r), 0);
const group = <T>(rows: T[], key: (row: T) => string | number) => {
  const map = new Map<string | number, T[]>();
  for (const row of rows) map.set(key(row), [...(map.get(key(row)) ?? []), row]);
  return map;
};

export const orders = (db: PrismaClient, where: object = {}) =>
  db.outboundOrder.findMany({ where, include: orderInclude, orderBy: [{ dueAt: "desc" }, { orderNo: "desc" }], take: 600 });
export type Order = Awaited<ReturnType<typeof orders>>[number];

export const isDelayed = (o: { stage: string; dueAt: Date; dispatchedAt: Date | null }, now: Date) =>
  !["CANCELLED", "DRAFT"].includes(o.stage) && (o.dispatchedAt ? o.dispatchedAt > o.dueAt : now > o.dueAt);

/** The counts of the order overview. Each is a filter of the sales order list. */
export const PIPELINE: [key: string, label: string, stages: string[]][] = [
  ["pending", "Pending allocation", ["CONFIRMED", "PENDING_ALLOCATION", "PARTIALLY_ALLOCATED"]],
  ["allocated", "Allocated", ["ALLOCATED"]],
  ["picking", "Picking", ["RELEASED", "PICKING", "PARTIALLY_PICKED", "AWAITING_REPLENISHMENT"]],
  ["vas", "Awaiting VAS", ["VAS"]],
  ["packing", "Packing and QC", ["PACKING"]],
  ["ready", "Ready and staged", ["READY_FOR_STAGING", "STAGED", "LOADING"]],
  ["dispatched", "Dispatched", ["DISPATCHED"]],
  ["delivered", "Delivered", ["DELIVERED", "PARTIALLY_DELIVERED", "CLOSED"]],
];

export async function waveBoard(db: PrismaClient, now: Date, day = dayKey(now)) {
  const [waves, rows, pickers, shipments] = await Promise.all([
    db.wave.findMany({ where: { day }, orderBy: { seq: "asc" } }),
    db.outboundOrder.findMany({ where: { wave: { day } }, include: orderInclude }),
    availablePickers(db),
    db.shipment.findMany({ where: { waveCode: { in: (await db.wave.findMany({ where: { day }, select: { code: true } })).map((w) => w.code) } } }),
  ]);
  return WAVES.map((plan) => {
    const wave = waves.find((w) => w.seq === plan.seq) ?? null;
    const own = rows.filter((o) => o.waveId === wave?.id && o.stage !== "CANCELLED");
    const lines = own.flatMap((o) => o.lines);
    const allocations = lines.flatMap((l) => l.allocations).filter((a) => a.status !== "RELEASED");
    const work = workload(allocations);
    const assigned = new Set(allocations.filter((a) => a.status === "OPEN" && a.assigneeId).map((a) => a.assigneeId));
    const released = Boolean(wave?.releasedAt);
    const workers = released ? assigned.size || pickers.length : pickers.length;
    const pickStart = atHour(day, plan.pickStart).getTime();
    const pickEnd = atHour(day, plan.pickEnd).getTime();
    const window = productiveHours(plan.pickStart, plan.pickEnd);
    const eta = forecast({ remainingHours: work.remainingHours, workers, now: now.getTime(), earliestStart: pickStart, deadline: pickEnd });
    const trips = shipments.filter((s) => s.waveCode === wave?.code);
    const departed = trips.filter((t) => t.departedAt).length;
    const ordered = sum(lines, (l) => l.orderedQty);
    return {
      plan, wave, day,
      orders: own,
      lines: lines.length,
      cartons: sum(lines.filter((l) => l.sku.pickType === "PALLET_FACE"), (l) => Math.floor(l.orderedQty / l.sku.unitsPerCarton)),
      coils: sum(lines.filter((l) => l.sku.pickType === "WIRE_CAGE"), (l) => l.orderedQty),
      kits: sum(lines.filter((l) => l.sku.pickType === "KIT"), (l) => l.orderedQty),
      pallets: allocations.filter((a) => a.method === "PALLET").length,
      allocatedPct: ordered ? Math.round((sum(lines, (l) => l.allocatedQty) / ordered) * 100) : 0,
      shortLines: lines.filter((l) => l.shortQty > 0).length,
      work,
      completion: allocations.length ? Math.round((allocations.filter((a) => a.status === "PICKED").length / allocations.length) * 100) : 0,
      requiredHours: work.hours,
      availableHours: workers * window,
      workers,
      staffNeeded: window ? Math.ceil(work.hours / window) : 0,
      eta: eta.eta ? new Date(eta.eta) : null,
      lateMinutes: eta.lateMinutes,
      pickEnd: new Date(pickEnd),
      departBy: atHour(day, plan.departBy),
      trips: trips.length,
      departed,
    };
  });
}
export type WaveView = Awaited<ReturnType<typeof waveBoard>>[number];

export type LaneState = "green" | "amber" | "red" | "blue" | "purple" | "grey";

export interface LaneView {
  code: string;
  bay: number;
  level: number;
  position: number;
  skuCode: string | null;
  skuName: string;
  skuId: number | null;
  family: string | null;
  velocity: string | null;
  uom: string;
  units: number;
  unitsPerCarton: number;
  cartons: number;
  front: number;
  min: number;
  max: number;
  pending: number;
  pendingPicks: number;
  nextRefill: string | null;
  hoursToEmpty: number | null;
  state: LaneState;
  note: string;
  pickers: string[];
  orders: string[];
  exception: string | null;
}

/** Every pick face and carton-flow lane with what stands in it and what is coming. */
export async function forwardLine(db: PrismaClient, now: Date) {
  const [places, allocations, tasks, exceptions, users, picks] = await Promise.all([
    db.location.findMany({ where: { type: { in: ["CARTON_LANE", "PICK_FACE"] } }, include: { balances: true, assignedSku: true }, orderBy: { code: "asc" } }),
    db.allocation.findMany({ where: { status: "OPEN" }, include: { line: { include: { outboundOrder: true } }, location: true } }),
    db.task.findMany({ where: { type: "REPLENISHMENT", status: { in: [...OPEN_TASK] } } }),
    db.opsException.findMany({ where: { resolvedAt: null } }),
    db.user.findMany(),
    db.inventoryTransaction.findMany({ where: { type: "PICK", occurredAt: { gte: new Date(now.getTime() - 4 * H), lte: now } }, select: { fromLocationId: true, quantity: true } }),
  ]);
  const name = new Map(users.map((u) => [u.id, u.name.replace(/^Demo /, "")]));
  const views: LaneView[] = places.map((place) => {
    const sku = place.assignedSku;
    const face = place.type === "PICK_FACE";
    const bay = face ? 0 : (place.bay ?? 0);
    const units = sum(place.balances, (b) => b.quantity);
    const upc = sku?.unitsPerCarton ?? 1;
    const limits = sku ? (face ? faceLimits(place, sku) : laneLimits(place, sku.code)) : { min: 0, max: 0 };
    const here = allocations.filter((a) => a.locationId === place.id);
    const task = tasks.find((t) => (JSON.parse(t.detail ?? "{}").lanes ?? []).some((l: { code: string }) => l.code === place.code));
    const exception = exceptions.find((e) => e.entity === place.code)?.detail ?? null;
    const cartons = Math.ceil(units / upc);
    const taken = sum(picks.filter((p) => p.fromLocationId === place.id), (p) => p.quantity);
    const hoursToEmpty = units > 0 && taken > 0 ? units / (taken / 4) : null;
    const waiting = sku ? allocations.filter((a) => a.skuId === sku.id && a.line?.outboundOrder.releasedAt && awaitingRefill(a)).length : 0;
    let state: LaneState = "green";
    let note = "Sufficient stock";
    if (!sku) [state, note] = ["grey", "Unallocated lane"];
    else if (place.blocked || exception) [state, note] = ["red", place.blocked ? "Blocked" : "Exception reported"];
    else if (task) [state, note] = ["purple", "Refill in progress"];
    else if (units === 0) [state, note] = waiting ? ["red", "Empty, picks are waiting"] : ["grey", "Empty"];
    else if (here.some((a) => a.line?.outboundOrder.releasedAt)) [state, note] = ["blue", "Picks waiting here"];
    else if (cartons <= limits.min) [state, note] = ["amber", "At or below minimum"];
    return {
      code: place.code, bay, level: place.level ?? 1, position: place.position ?? Number(place.code.slice(3)), skuCode: sku?.code ?? null,
      skuName: sku?.name ?? "", skuId: sku?.id ?? null, family: sku?.family ?? null, velocity: sku?.velocityClass ?? null, uom: sku?.baseUom ?? "",
      units, unitsPerCarton: upc, cartons, front: units % upc || (units ? upc : 0), min: limits.min, max: limits.max,
      pending: sum(here, (a) => a.quantity), pendingPicks: here.length, nextRefill: task ? `Task ${task.id}, ${task.status.replaceAll("_", " ").toLowerCase()}` : null,
      hoursToEmpty, state, note,
      pickers: [...new Set(here.flatMap((a) => (a.assigneeId ? [name.get(a.assigneeId)!] : [])))],
      orders: [...new Set(here.flatMap((a) => (a.line ? [a.line.outboundOrder.orderNo] : [])))].slice(0, 8),
      exception,
    };
  });
  const lanes = views.filter((v) => v.bay > 0);
  return {
    faces: views.filter((v) => v.bay === 0),
    lanes,
    counts: {
      racks: new Set(lanes.map((l) => l.bay)).size,
      theoretical: 9 * 6 * 3,
      allocated: lanes.filter((l) => l.skuCode).length,
      unallocated: 9 * 6 * 3 - lanes.filter((l) => l.skuCode).length,
      fastSkus: new Set(lanes.filter((l) => l.velocity === "A").map((l) => l.skuCode)).size,
      fastLanes: lanes.filter((l) => l.velocity === "A").length,
      slowSkus: new Set(lanes.filter((l) => l.skuCode && l.velocity !== "A").map((l) => l.skuCode)).size,
      slowLanes: lanes.filter((l) => l.skuCode && l.velocity !== "A").length,
    },
  };
}

/** Per product: pick-location stock against released demand and reserve. */
export async function replenishmentNeeds(db: PrismaClient) {
  const [skus, allocations, tasks] = await Promise.all([
    db.sku.findMany({
      where: { pickType: { in: ["PALLET_FACE", "CARTON_FLOW"] } },
      include: { homeLocations: { where: { type: { in: ["CARTON_LANE", "PICK_FACE"] } }, include: { balances: true } } },
      orderBy: { code: "asc" },
    }),
    db.allocation.findMany({ where: { status: "OPEN" }, include: { location: true, line: { include: { outboundOrder: true } } } }),
    db.task.findMany({ where: { type: "REPLENISHMENT", status: { in: [...OPEN_TASK] } } }),
  ]);
  const reserve = await db.inventoryBalance.groupBy({ by: ["skuId"], where: { status: "AVAILABLE", location: { type: { in: ["RESERVE", "WING_STORAGE"] } } }, _sum: { quantity: true } });
  return skus
    .map((sku) => {
      const upc = sku.unitsPerCarton;
      const own = allocations.filter((a) => a.skuId === sku.id);
      const units = sum(sku.homeLocations, (l) => sum(l.balances, (b) => b.quantity));
      const min = sum(sku.homeLocations, (l) => (l.type === "PICK_FACE" ? faceLimits(l, sku).min : laneLimits(l, sku.code).min)) * upc;
      const max = sum(sku.homeLocations, (l) => (l.type === "PICK_FACE" ? faceLimits(l, sku).max : laneLimits(l, sku.code).max)) * upc;
      const demand = sum(own.filter((a) => a.line?.outboundOrder.releasedAt), (a) => a.quantity);
      const waiting = sum(own.filter((a) => a.line?.outboundOrder.releasedAt && awaitingRefill(a)), (a) => a.quantity);
      const reservedHere = sum(own.filter((a) => a.location.type === "CARTON_LANE" || a.location.type === "PICK_FACE"), (a) => a.quantity);
      const open = tasks.filter((t) => t.skuCode === sku.code);
      return {
        sku, units, min, max, demand, waiting, reserved: reservedHere, reserve: reserve.find((r) => r.skuId === sku.id)?._sum.quantity ?? 0,
        recommended: open.length || (waiting === 0 && units - reservedHere > min) ? 0 : Math.max(0, max - units),
        task: open[0] ?? null,
        urgency: waiting && units === 0 ? 3 : waiting ? 2 : units - reservedHere <= min ? 1 : 0,
      };
    })
    .sort((a, b) => b.urgency - a.urgency || b.waiting - a.waiting || a.units / (a.max || 1) - b.units / (b.max || 1));
}

export async function stagingBoard(db: PrismaClient, now: Date) {
  const [shipments, units, customers] = await Promise.all([
    db.shipment.findMany({ where: { stage: { notIn: ["IN_TRANSIT", "ARRIVED", "DELIVERED"] }, lane: { not: null } }, include: { orders: true }, orderBy: { lane: "asc" } }),
    db.handlingUnit.findMany({ where: { positionCode: { not: null }, parentId: null, status: { in: ["STAGED", "LOADED"] } }, include: { items: true, order: true, children: { include: { items: true, order: true } } } }),
    db.customer.findMany(),
  ]);
  const skus = new Map((await db.sku.findMany()).map((s) => [s.id, s]));
  const byCustomer = new Map(customers.map((c) => [c.id, c]));
  return Array.from({ length: STAGING.lanes }, (_, i) => {
    const lane = i + 1;
    const shipment = shipments.find((s) => s.lane === lane) ?? null;
    const ready = shipment ? shipment.orders.filter((o) => ["STAGED", "LOADING"].includes(o.stage)).length : 0;
    const positions = Array.from({ length: STAGING.positionsPerLane }, (_, p) => {
      const code = `OUT-S${lane}-${p + 1}`;
      const unit = units.find((u) => u.positionCode === code && u.status === "STAGED") ?? null;
      const parts = unit ? (unit.children.length ? unit.children : [unit]) : [];
      const items = parts.flatMap((u) => u.items);
      const ordersHere = [...new Map(parts.flatMap((u) => (u.order ? [[u.order.orderNo, u.order] as const] : []))).values()];
      const loading = shipment?.stage === "LOADING";
      const state = !shipment ? "Empty" : unit ? (ordersHere.some((o) => o.holdReason) ? "Blocked" : loading ? "Loading" : shipment.orders.every((o) => ["STAGED", "LOADING"].includes(o.stage)) ? "Ready" : "Partially consolidated") : loading || units.some((u) => u.positionCode?.startsWith(`OUT-S${lane}-`)) ? "Reserved" : "Awaiting stock";
      return {
        code, state, unit,
        cartons: parts.filter((u) => u.kind === "CARTON" || u.kind === "FULL_CARTON").length,
        kits: parts.filter((u) => u.kind === "KIT").length,
        coils: sum(parts.filter((u) => u.kind === "COIL"), (u) => sum(u.items, (x) => x.quantity)),
        weightKg: unit ? unit.tareKg + sum(items, (x) => x.quantity * skus.get(x.skuId)!.unitWeightKg) + (unit.children.length ? sum(parts, (u) => u.tareKg) : 0) : 0,
        orders: ordersHere.map((o) => ({ orderNo: o.orderNo, customer: byCustomer.get(o.customerId)!.name, drop: byCustomer.get(o.customerId)!.dropSequence ?? 0 })),
        products: [...group(items, (x) => x.skuId)].map(([id, rows]) => `${skus.get(Number(id))!.code} × ${sum(rows, (r) => r.quantity)}`),
        stagedAt: unit?.stagedAt ?? null,
        overdue: Boolean(unit && shipment && now > shipment.plannedDepartureAt),
      };
    });
    return {
      lane, shipment, positions, ready,
      occupied: positions.filter((p) => p.unit).length,
      weightKg: sum(positions, (p) => p.weightKg),
    };
  });
}

export async function shipments(db: PrismaClient, where: object = {}) {
  return db.shipment.findMany({
    where,
    include: { orders: { include: { customer: true, lines: true } }, units: { include: { children: true } }, carrier: true },
    orderBy: [{ plannedDepartureAt: "desc" }, { shipmentNo: "asc" }],
    take: 200,
  });
}
export type ShipmentRow = Awaited<ReturnType<typeof shipments>>[number];

export function loadState(s: ShipmentRow, now: Date) {
  const top = s.units.filter((u) => !u.parentId && u.status !== "HELD");
  const loaded = top.filter((u) => ["LOADED", "SHIPPED", "DELIVERED", "REJECTED"].includes(u.status));
  const unfinished = s.units.filter((u) => u.status !== "HELD" && ["PICKING", "PICKED", "PACKED", "CHECKED"].includes(u.status)).length;
  const notPicked = s.orders.filter((o) => o.lines.some((l) => l.pickedQty < l.orderedQty)).length;
  const remainingMinutes = (top.length - loaded.length) * MINUTES.LOAD_PALLET + unfinished * 3;
  const eta = s.departedAt ? null : new Date(now.getTime() + remainingMinutes * 60_000);
  const toDeadline = Math.round((s.plannedDepartureAt.getTime() - now.getTime()) / 60_000);
  return {
    pallets: top.length, loaded: loaded.length, unfinished, notPicked, eta, toDeadline,
    risk: s.departedAt ? (s.departedAt > s.plannedDepartureAt ? "Left late" : "Left on time") : toDeadline < 0 ? "Overdue" : toDeadline < remainingMinutes || (toDeadline < 60 && notPicked > 0) ? "At risk" : "On time",
    weightPct: Math.round(((s.loadWeightKg ?? 0) / s.maxWeightKg) * 100),
    positionPct: Math.round((loaded.length / s.maxPallets) * 100),
  };
}

export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  sample: string;
  definition: string;
  benchmark?: string;
  href: string;
}

export interface KpiFilter {
  from?: Date;
  to?: Date;
  waveCode?: string;
  customerId?: number;
  method?: string;
  userId?: number;
}

/** Outbound measures over a period, from recorded events only. null means there is no sample. */
export async function kpis(db: PrismaClient, now: Date, filter: KpiFilter = {}): Promise<Kpi[]> {
  const from = filter.from ?? new Date(dayStart(now.getTime()));
  const to = filter.to ?? new Date(dayStart(now.getTime()) + 24 * H);
  const inPeriod = { gte: from, lt: to };
  const orderWhere = { ...(filter.customerId ? { customerId: filter.customerId } : {}), ...(filter.waveCode ? { wave: { code: filter.waveCode } } : {}) };
  const [picks, eligible, departures, units, tasks, workOrders, shipped, occupied] = await Promise.all([
    db.allocation.findMany({
      where: { status: "PICKED", completedAt: inPeriod, ...(filter.method ? { method: filter.method } : {}), ...(filter.userId ? { assigneeId: filter.userId } : {}), line: { outboundOrder: orderWhere } },
    }),
    db.outboundOrder.findMany({ where: { ...orderWhere, dueAt: inPeriod, confirmedAt: { not: null }, stage: { not: "CANCELLED" } }, include: { lines: true, shipment: true } }),
    db.shipment.findMany({ where: { plannedDepartureAt: inPeriod } }),
    db.handlingUnit.findMany({ where: { createdAt: inPeriod, ...(filter.waveCode || filter.customerId ? { order: orderWhere } : {}) }, include: { children: true } }),
    db.task.findMany({ where: { type: "REPLENISHMENT", status: "DONE", completedAt: inPeriod } }),
    db.kitWorkOrder.findMany({ where: { status: { in: ["DONE", "DISASSEMBLED"] }, completedAt: inPeriod } }),
    db.outboundOrder.findMany({ where: { ...orderWhere, dispatchedAt: inPeriod }, include: { lines: true } }),
    db.location.count({ where: { type: "OUTBOUND_STAGING", balances: { some: {} } } }),
  ]);
  const hours = (rows: { startedAt: Date | null; completedAt: Date | null }[]) => sum(rows, (r) => (r.startedAt && r.completedAt ? (r.completedAt.getTime() - r.startedAt.getTime()) / H : 0));
  const ratio = (n: number, d: number, scale = 100) => (d ? Math.round((n / d) * scale * 10) / 10 : null);
  const mean = (values: number[]) => (values.length ? Math.round((sum(values, (v) => v) / values.length) * 10) / 10 : null);
  const pickHours = hours(picks);
  const wrong = await db.auditLog.count({ where: { action: "PICK_QUARANTINE", occurredAt: inPeriod } });
  const cartons = units.filter((u) => u.kind === "CARTON" && u.packedAt);
  const packHours = sum(cartons, (u) => (u.packStartedAt && u.packedAt ? (u.packedAt.getTime() - u.packStartedAt.getTime()) / H : 0));
  const inspected = units.filter((u) => u.firstPass !== null);
  const kitHours = hours(workOrders);
  const inFull = (o: { lines: { orderedQty: number; shippedQty: number }[] }) => o.lines.every((l) => l.shippedQty >= l.orderedQty);
  // An order counts as due once its time has passed or it has left: open overdue orders stay in.
  const due = eligible.filter((o) => o.dispatchedAt || o.dueAt <= now);
  const lines = due.flatMap((o) => o.lines);
  const dueTrips = departures.filter((s) => s.departedAt || s.plannedDepartureAt <= now);
  const delivered = eligible.filter((o) => o.deliveredAt || o.dueAt.getTime() + 2 * H <= now.getTime());
  const onTimeDelivery = (o: (typeof eligible)[number]) => Boolean(o.deliveredAt && o.deliveredAt.getTime() <= o.dueAt.getTime() + 2 * H);
  const dwell = units.flatMap((u) => (u.stagedAt && u.loadedAt ? [(u.loadedAt.getTime() - u.stagedAt.getTime()) / 60_000] : []));
  const rows: Omit<Kpi, never>[] = [
    { key: "dispatched", label: "Orders dispatched", value: shipped.length, unit: "orders", sample: `${shipped.length} orders`, definition: "Orders whose vehicle passed the gate in the period.", href: "/orders/list?view=dispatched" },
    { key: "fill", label: "Order fill rate", value: ratio(due.filter((o) => o.dispatchedAt && inFull(o)).length, due.length), unit: "%", sample: `${due.length} due orders`, definition: "Due orders dispatched in full ÷ due orders, open overdue orders included.", href: "/orders/list" },
    { key: "lineFill", label: "Line fill rate", value: ratio(lines.filter((l) => l.shippedQty >= l.orderedQty).length, lines.length), unit: "%", sample: `${lines.length} due lines`, definition: "Due order lines dispatched in full ÷ due order lines.", href: "/orders/list" },
    { key: "productivity", label: "Picking productivity", value: pickHours ? Math.round(picks.length / pickHours) : null, unit: "lines/h", sample: `${picks.length} picks, ${pickHours.toFixed(1)} h`, definition: "Completed pick lines ÷ time between start and confirmation.", benchmark: `Planning: carton ${PICK_RATE.CARTON}, loose ${PICK_RATE.UNIT}, coil ${PICK_RATE.COIL}`, href: "/picking/live" },
    { key: "accuracy", label: "Picking accuracy", value: ratio(picks.length, picks.length + wrong), unit: "%", sample: `${picks.length} verified picks`, definition: "Scan-verified picks ÷ verified picks plus picks found damaged. Refused scans never post.", benchmark: "Target ≥ 99.9%", href: "/picking/exceptions" },
    { key: "replenCycle", label: "Replenishment cycle time", value: mean(tasks.flatMap((t) => (t.startedAt && t.completedAt ? [(t.completedAt.getTime() - t.startedAt.getTime()) / 60_000] : []))), unit: "min", sample: `${tasks.length} tasks`, definition: "Completion − pallet retrieval.", benchmark: `Travel planning value ${MINUTES.REPLENISH_TRAVEL} min per pallet`, href: "/replenishment/tasks?view=history" },
    { key: "replenResponse", label: "Replenishment response", value: mean(tasks.flatMap((t) => (t.startedAt ? [(t.startedAt.getTime() - t.createdAt.getTime()) / 60_000] : []))), unit: "min", sample: `${tasks.length} tasks`, definition: "Retrieval start − request.", href: "/replenishment/tasks?view=history" },
    { key: "packing", label: "Packing productivity", value: packHours ? Math.round(cartons.length / packHours) : null, unit: "cartons/h", sample: `${cartons.length} cartons`, definition: "Cartons packed ÷ time from first weighing to sealing.", benchmark: `Planning ${MINUTES.PACK_CARTON} min per order`, href: "/packing" },
    { key: "firstPass", label: "First-pass yield", value: ratio(inspected.filter((u) => u.firstPass).length, inspected.length), unit: "%", sample: `${inspected.length} cartons weighed`, definition: "Cartons passing the first weighing ÷ cartons weighed.", href: "/packing" },
    { key: "vas", label: "VAS productivity", value: kitHours ? Math.round(sum(workOrders, (w) => w.quantity) / kitHours) : null, unit: "kits/h", sample: `${workOrders.length} work orders`, definition: "Kits assembled ÷ time from release to assembly.", href: "/packing/kitting" },
    { key: "cycle", label: "Order cycle time", value: mean(shipped.map((o) => (o.dispatchedAt!.getTime() - o.orderedAt.getTime()) / H)), unit: "h", sample: `${shipped.length} orders`, definition: "Dispatch − order creation.", href: "/orders/list?view=dispatched" },
    { key: "staging", label: "Staging utilisation", value: ratio(occupied, STAGING.lanes * STAGING.positionsPerLane), unit: "%", sample: `${occupied} of 32 positions, now`, definition: "Occupied outbound positions ÷ 32.", href: "/outbound/staging" },
    { key: "dwell", label: "Staging dwell time", value: mean(dwell), unit: "min", sample: `${dwell.length} units`, definition: "Loading − staging confirmation.", href: "/outbound/staging" },
    { key: "onTimeDispatch", label: "On-time dispatch", value: ratio(dueTrips.filter((s) => s.departedAt && s.departedAt <= s.plannedDepartureAt).length, dueTrips.length), unit: "%", sample: `${dueTrips.length} due departures`, definition: "Vehicles gone by their deadline ÷ vehicles due, overdue vehicles included.", href: "/outbound/dispatch" },
    { key: "onTimeDelivery", label: "On-time delivery", value: ratio(delivered.filter(onTimeDelivery).length, delivered.length), unit: "%", sample: `${delivered.length} due orders`, definition: "Delivered by the due time plus two hours (assumed window) ÷ due orders.", href: "/outbound/dispatch?view=tracking" },
    { key: "otif", label: "OTIF", value: ratio(delivered.filter((o) => onTimeDelivery(o) && o.lines.every((l) => l.deliveredQty >= l.orderedQty)).length, delivered.length), unit: "%", sample: `${delivered.length} due orders`, definition: "Delivered on time and in full ÷ due orders.", href: "/outbound/dispatch?view=tracking" },
  ];
  return rows;
}

export interface Resource {
  id: number;
  code: string;
  name: string;
  role: string;
  group: string;
  task: string | null;
  href: string;
  since: Date | null;
  status: "Working" | "Assigned" | "Available" | "On break";
  upcoming: number;
}

/** Who is doing what, from the open work assigned to each person. */
export async function resources(db: PrismaClient) {
  const [users, picks, tasks, kits, cartons] = await Promise.all([
    db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    db.allocation.findMany({ where: { status: "OPEN", assigneeId: { not: null }, line: { outboundOrder: { releasedAt: { not: null } } } }, include: { sku: true, location: true }, orderBy: { id: "asc" } }),
    db.task.findMany({ where: { status: { in: ["ASSIGNED", "ACCEPTED", "IN_PROGRESS", "AWAITING_CONFIRMATION", "TRAVELLING"] } }, orderBy: { id: "asc" } }),
    db.kitWorkOrder.findMany({ where: { status: { in: ["RELEASED", "PICKED", "VERIFIED"] } } }),
    db.handlingUnit.findMany({ where: { status: "PICKED", kind: "CARTON", packStartedAt: { not: null } } }),
  ]);
  const methodGroup: Record<string, string> = { CARTON: "Full-carton picking", UNIT: "Carton-flow picking", COIL: "Wire picking", PALLET: "Full-pallet picking", KIT: "Kit picking" };
  const roleGroup: Record<string, string> = {
    RECEIVING_OPERATOR: "Receiving", QC_INSPECTOR: "QC", FORKLIFT_OPERATOR: "Put-away and replenishment", PICKER: "Picking",
    PACKING_VAS_OPERATOR: "Packing and kitting", DISPATCH_OFFICER: "Loading", SHIFT_SUPERVISOR: "Supervision", WAREHOUSE_MANAGER: "Supervision", GATE_OFFICER: "Gate",
  };
  const list: Resource[] = users
    .filter((u) => roleGroup[u.role])
    .map((u) => {
      const mine = picks.filter((p) => p.assigneeId === u.id);
      const task = tasks.find((t) => t.assigneeId === u.id);
      const kit = kits.find((k) => k.assigneeId === u.id);
      const carton = cartons.find((c) => c.packedById === u.id);
      const base = { id: u.id, code: u.code, name: u.name, role: u.role, group: roleGroup[u.role], upcoming: Math.max(0, mine.length - 1) };
      if (task) return { ...base, group: task.type === "REPLENISHMENT" ? "Replenishment" : "Put-away", task: `${task.type === "REPLENISHMENT" ? "Refill" : "Put-away"} ${task.skuCode ?? ""} ${task.fromCode ?? ""} → ${task.toCode ?? ""}`, href: task.type === "REPLENISHMENT" ? "/replenishment/tasks" : "/inbound/putaway", since: task.acceptedAt ?? task.createdAt, status: "Working" as const };
      if (kit) return { ...base, group: "Packing and kitting", task: `Kit ${kit.code} at ${kit.station}`, href: "/packing/kitting", since: kit.startedAt, status: "Working" as const };
      if (carton) return { ...base, task: `Packing ${carton.code}`, href: `/packing/station?unit=${carton.code}`, since: carton.packStartedAt, status: "Working" as const };
      if (mine.length) {
        const next = mine[0];
        return { ...base, group: methodGroup[next.method] ?? "Picking", task: `PT-${next.id} ${next.sku.code} at ${next.location.code}`, href: next.method === "COIL" ? "/picking/wire" : `/picking/workstation?task=${next.id}`, since: next.startedAt, status: next.startedAt ? ("Working" as const) : ("Assigned" as const) };
      }
      return { ...base, task: null, href: "/resources", since: null, status: u.onBreak ? ("On break" as const) : ("Available" as const) };
    });
  return list;
}

/** Work in progress and waiting at each stage, so that the queue that is growing can be seen. */
export async function stageQueues(db: PrismaClient, now: Date) {
  const rows = await db.outboundOrder.findMany({ where: { stage: { notIn: ["CANCELLED", "CLOSED", "DELIVERED", "PARTIALLY_DELIVERED", "DRAFT"] } } });
  const stages: [string, string[], (o: (typeof rows)[number]) => Date | null, string][] = [
    ["Allocation", ["CONFIRMED", "PENDING_ALLOCATION", "PARTIALLY_ALLOCATED"], (o) => o.confirmedAt, "/orders/allocation"],
    ["Wave release", ["ALLOCATED"], (o) => o.allocatedAt, "/picking"],
    ["Replenishment", ["AWAITING_REPLENISHMENT"], (o) => o.releasedAt, "/replenishment/tasks"],
    ["Picking", ["RELEASED", "PICKING", "PARTIALLY_PICKED"], (o) => o.releasedAt, "/picking/live"],
    ["VAS", ["VAS"], (o) => o.releasedAt, "/packing/kitting"],
    ["Packing and QC", ["PACKING"], (o) => o.pickedAt ?? o.pickStartedAt, "/packing"],
    ["Staging", ["READY_FOR_STAGING"], (o) => o.packedAt, "/outbound/staging"],
    ["Loading", ["STAGED", "LOADING"], (o) => o.stagedAt, "/outbound/loading"],
    ["Delivery", ["DISPATCHED"], (o) => o.dispatchedAt, "/outbound/dispatch?view=tracking"],
  ];
  return stages.map(([label, codes, since, href]) => {
    const here = rows.filter((o) => codes.includes(o.stage));
    const waits = here.flatMap((o) => (since(o) ? [(now.getTime() - since(o)!.getTime()) / 60_000] : []));
    return {
      label, href, waiting: here.length,
      longestMinutes: waits.length ? Math.round(Math.max(...waits)) : null,
      averageMinutes: waits.length ? Math.round(sum(waits, (w) => w) / waits.length) : null,
      overdue: here.filter((o) => now > o.dueAt).length,
    };
  });
}

/** The queue a supervisor should look at first: overdue orders, then the longest wait. */
export function bottleneck(queues: Awaited<ReturnType<typeof stageQueues>>) {
  const busy = queues.filter((q) => q.waiting > 0 && q.label !== "Delivery");
  return busy.sort((a, b) => b.overdue - a.overdue || b.waiting * (b.averageMinutes ?? 1) - a.waiting * (a.averageMinutes ?? 1))[0] ?? null;
}

/** Full-day planning comparison, computed without animating thousands of lines. */
export function dayScenario(input: { lines: number; orders: number; staff: number; pickers: number; packers: number }) {
  const pickHours = input.lines * (PROFILE.mix.CARTON / PICK_RATE.CARTON + PROFILE.mix.UNIT / PICK_RATE.UNIT + PROFILE.mix.COIL / PICK_RATE.COIL);
  const windows = sum([...WAVES], (w) => productiveHours(w.pickStart, w.pickEnd));
  const pickCapacity = input.pickers * windows;
  const packHours = (input.orders * MINUTES.PACK_CARTON) / 60;
  const packCapacity = input.packers * windows;
  const pallets = (input.orders / PROFILE.ordersPerDay) * 64;
  const trips = Math.ceil(pallets / 4);
  const refills = Math.round((input.lines / PROFILE.linesPerOrder / PROFILE.ordersPerDay) * 60);
  return {
    pickHours, pickCapacity, backlogLines: pickHours > pickCapacity ? Math.round(input.lines * (1 - pickCapacity / pickHours)) : 0,
    packHours, packCapacity, pallets: Math.round(pallets), trips, tripCapacity: 18, refills,
    stagingPeak: Math.min(100, Math.round(((pallets * 0.7) / 32) * 100)),
    onTime: pickHours <= pickCapacity && packHours <= packCapacity && trips <= 18,
  };
}
