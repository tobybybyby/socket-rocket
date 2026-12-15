/**
 * The digital twin's view of the warehouse: one batched, read-only picture built from the same
 * tables every other screen uses. Nothing here writes, and nothing is invented.
 */
import { inFleet } from "../../config/fleet";
import { laneCartons } from "../../domain/catalog";
import { RETURN_DONE, ROSTER, UNAVAILABLE } from "../../domain/control";
import { rtvArea } from "../control/rtv";
import { minutesBetween } from "../../domain/inbound";
import { can, ROLES, type RoleCode } from "../../domain/rbac";
import { anchorOf, DOCKS, MEASURED, zoneByCode, ZONES } from "../../domain/spatial";
import { EMPTY_LOCATION, type CartonState, type EquipmentState, type ExceptionState, type LocationState, type ReverseRecord, type RtvState, type TwinSnapshot, type VehicleState, type WorkerState, type ZoneState } from "../../domain/twin";
import type { PrismaClient } from "../../generated/prisma/client";
import { openExceptions } from "../exceptions";
import { faceLimits, laneLimits, OPEN_TASK } from "../outbound/replenishment";

export interface Viewer {
  role: RoleCode;
}

/** Names of colleagues are for those who supervise them. */
export const seesNames = (role: RoleCode) => can(role, "inbound.supervise") || can(role, "outbound.supervise");

export interface SnapshotOptions {
  now: Date;
  viewer: Viewer;
  mode: "recorded" | "demo";
  modeLabel: string;
  engine: TwinSnapshot["engine"];
  /** Days of pick transactions behind the heatmap. */
  pickDays?: number;
}

const ACTIVE_TASK = ["ASSIGNED", "ACCEPTED", "IN_PROGRESS", "TRAVELLING", "AWAITING_CONFIRMATION"] as const;

const HOME_ZONE: Partial<Record<RoleCode, string>> = {
  PICKER: "PICK", PACKING_VAS_OPERATOR: "PACK", DISPATCH_OFFICER: "OUTBOUND", RECEIVING_OPERATOR: "INBOUND", QC_INSPECTOR: "INBOUND",
  FORKLIFT_OPERATOR: "AXIS", GATE_OFFICER: "GATE2", MAINTENANCE_TECHNICIAN: "CHARGING", INVENTORY_CONTROLLER: "RESERVE",
};

export async function locationStates(db: PrismaClient, now: Date, pickDays = 30): Promise<LocationState[]> {
  const [locations, skus, holds, allocations, reservations, tasks, countLines, picks, returned] = await Promise.all([
    db.location.findMany({ where: { type: { not: "VIRTUAL" } }, include: { balances: { include: { lot: true, lpn: true } } } }),
    db.sku.findMany(),
    db.qualityHold.findMany({ where: { closedAt: null } }),
    db.allocation.findMany({ where: { status: "OPEN" } }),
    db.locationReservation.findMany(),
    db.task.findMany({ where: { type: "REPLENISHMENT", status: { in: [...OPEN_TASK] } } }),
    db.cycleCountLine.findMany({ include: { cycleCount: true }, where: { cycleCount: { stage: { not: "CANCELLED" } } }, orderBy: { id: "asc" } }),
    db.inventoryTransaction.groupBy({ by: ["fromLocationId"], where: { type: "PICK", occurredAt: { gte: new Date(now.getTime() - pickDays * 86_400_000) }, reversedBy: null }, _count: { _all: true } }),
    db.inventoryTransaction.findMany({ where: { type: "CUSTOMER_RETURN" }, select: { toLpnId: true, skuId: true } }),
  ]);
  const sku = new Map(skus.map((s) => [s.id, s]));
  const pickCount = new Map(picks.map((p) => [p.fromLocationId, p._count._all]));
  const damaged = new Set(holds.filter((h) => h.condition === "DAMAGED").map((h) => h.lpnCode));
  const fromCustomer = new Set(returned.flatMap((r) => (r.toLpnId ? [`${r.toLpnId}:${r.skuId}`] : [])));
  const reservedCodes = new Set(reservations.map((r) => r.locationCode));
  const counting = new Map<string, LocationState["counting"]>();
  // The newest count of a location wins.
  for (const line of countLines) {
    const c = line.cycleCount;
    counting.set(line.locationCode, c.stage === "CLOSED" ? "completed" : c.stage === "SUBMITTED" || c.stage === "RECOUNT" ? "disputed" : c.stage === "PLANNED" ? "planned" : "active");
  }
  const refill = new Map<string, "pending" | "emergency">();
  for (const t of tasks) {
    const detail = JSON.parse(t.detail ?? "{}") as { lanes?: { code: string }[] };
    for (const code of [t.toCode, ...(detail.lanes ?? []).map((l) => l.code)]) if (code) refill.set(code, t.subtype === "EMERGENCY" ? "emergency" : "pending");
  }

  const out: LocationState[] = [];
  for (const l of locations) {
    const rows = l.balances.filter((b) => b.quantity > 0);
    const state: LocationState = { ...EMPTY_LOCATION(l.code), type: l.type };
    const velocity: string[] = [];
    let oldest: number | null = null;
    for (const b of rows) {
      const s = sku.get(b.skuId)!;
      if (s.baseUom === "coil") state.coils += b.quantity;
      else state.pieces += b.quantity;
      if (!state.skus.includes(s.code)) state.skus.push(s.code);
      if (b.lpn && !state.lpns.includes(b.lpn.code)) state.lpns.push(b.lpn.code);
      if (!state.lots.includes(b.lot.lotNo)) state.lots.push(b.lot.lotNo);
      if (!state.statuses.includes(b.status)) state.statuses.push(b.status);
      if (b.status === "HOLD") state.held = true;
      if (b.lpn && damaged.has(b.lpn.code)) state.damaged = true;
      if (b.lpnId && fromCustomer.has(`${b.lpnId}:${b.skuId}`)) state.returned = true;
      if (s.velocityClass) velocity.push(s.velocityClass);
      const age = Math.max(0, Math.floor((now.getTime() - b.lot.receivedAt.getTime()) / 86_400_000));
      oldest = oldest === null ? age : Math.max(oldest, age);
    }
    state.abc = (velocity.sort()[0] as LocationState["abc"]) ?? null;
    state.ageDays = oldest;
    state.allocated = allocations.filter((a) => a.locationId === l.id).reduce((n, a) => n + a.quantity - a.pickedQty, 0);
    state.reserved = reservedCodes.has(l.code);
    state.blocked = l.blocked;
    state.maintenance = l.maintenance;
    state.counting = counting.get(l.code) ?? null;
    state.picks = pickCount.get(l.id) ?? 0;
    const home = l.assignedSkuId ? sku.get(l.assignedSkuId) : null;
    if (home && (l.type === "PICK_FACE" || l.type === "CARTON_LANE")) {
      const units = rows.reduce((n, b) => n + b.quantity, 0);
      const limits = l.type === "PICK_FACE" ? faceLimits(l, home) : laneLimits(l, home.code);
      state.cartons = Math.ceil(units / home.unitsPerCarton);
      state.min = limits.min;
      state.max = l.type === "CARTON_LANE" ? (l.maxCartons ?? laneCartons(home.code)) : limits.max;
      if (!state.skus.length) state.skus.push(home.code);
      state.replen = refill.get(l.code) ?? (state.cartons < limits.min || state.cartons === 0 ? "below" : state.cartons <= limits.min ? "approaching" : "healthy");
    }
    // Empty, unremarkable positions are implied, which keeps the picture small.
    const notable = rows.length || state.reserved || state.blocked || state.counting || state.picks || state.replen;
    if (notable) out.push(state);
  }
  return out;
}

async function equipmentStates(db: PrismaClient, viewer: Viewer): Promise<EquipmentState[]> {
  const [equipment, users, tasks] = await Promise.all([
    db.equipment.findMany({ where: inFleet, orderBy: { code: "asc" } }),
    db.user.findMany(),
    db.task.findMany({ where: { status: { in: [...ACTIVE_TASK] }, equipmentCode: { not: null } } }),
  ]);
  const forklifts = MEASURED.forklifts.slice().sort((a, b) => b[0] - a[0]);
  const stackers = MEASURED.stackers;
  const chargers = [1.6, 4.7, 7.9, 9.6];
  let ll = 0;
  const place = (code: string, type: string, status: string, zone: string | null) => {
    const n = Number(code.split("-").at(-1)) || 1;
    if (type === "Reach truck") {
      // Parked at the charger when it cannot work.
      if (UNAVAILABLE.includes(status)) return { x: -44.2, y: chargers[(n - 1) % 4], model: "forklift" as const };
      const p = forklifts[(n - 1) % forklifts.length];
      return { x: p[0], y: p[1], model: "forklift" as const };
    }
    if (type === "Electric pallet jack") {
      const p = stackers[n - 1];
      return p ? { x: p[0], y: p[1], model: "stacker" as const } : { x: -40.5, y: (n - 5) * 2.2, model: "stacker" as const };
    }
    if (type === "Low-level order picker") return { x: -27 + ll++ * 16, y: 12.6, model: "palletJack" as const };
    const fixed: Record<string, [number, number]> = {
      "Telescopic conveyor": [12.5, -2], "Pick-and-pass conveyor": [-4, 6.7], "Pick-to-light": [3, 10.2], "QC scale": [19.5, -0.7],
    };
    const byZone: Record<string, [number, number]> = { "Pick line": [-12, 10.2], Receiving: [21.5, -0.7], "Outbound dock": [-22.5, 0.6], Packing: [-5, 0.6] };
    const [x, y] = fixed[type] ?? byZone[zone ?? ""] ?? [-3 - n, 0.6];
    return { x, y, model: null };
  };
  return equipment.map((e) => {
    const { x, y, model } = place(e.code, e.type, e.status, e.zone);
    const task = tasks.find((t) => t.equipmentCode === e.code);
    const user = users.find((u) => u.id === (e.assignedUserId ?? task?.assigneeId));
    return {
      code: e.code, name: e.name ?? e.type, type: e.type, status: e.status, at: { x, y }, model,
      assigned: user ? (seesNames(viewer.role) ? user.name : ROLES[user.role]) : null,
      task: task ? `${task.type.toLowerCase().replaceAll("_", " ")} ${task.lpnCode ?? task.skuCode ?? ""}`.trim() : null,
      battery: e.batteryPct,
      zone: ZONES.find((z) => x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1)?.code ?? null,
    };
  });
}

async function workerStates(db: PrismaClient, viewer: Viewer): Promise<{ workers: WorkerState[]; roster: WorkerState[]; workforce: TwinSnapshot["workforce"] }> {
  const [users, tasks, picks, packing, equipment, locations] = await Promise.all([
    db.user.findMany({ where: { active: true, onShift: true, directLabour: true }, orderBy: { code: "asc" } }),
    db.task.findMany({ where: { status: { in: [...ACTIVE_TASK] }, assigneeId: { not: null } }, orderBy: { id: "asc" } }),
    db.allocation.findMany({ where: { status: "OPEN", assigneeId: { not: null }, line: { outboundOrder: { releasedAt: { not: null }, dispatchedAt: null } } }, include: { location: true, sku: true }, orderBy: { id: "asc" } }),
    db.handlingUnit.findMany({ where: { packedById: { not: null }, status: { in: ["PICKED", "PACKING"] }, packStartedAt: { not: null }, packedAt: null } }),
    db.equipment.findMany({ where: { assignedUserId: { not: null } } }),
    db.location.findMany({ select: { code: true } }),
  ]);
  const known = new Set(locations.map((l) => l.code));
  const stuck = await db.task.findMany({ where: { status: "EXCEPTION", assigneeId: { not: null } } });
  const workers: WorkerState[] = [];
  const roster: WorkerState[] = [];
  for (const u of users) {
    const task = tasks.find((t) => t.assigneeId === u.id);
    const pick = picks.find((p) => p.assigneeId === u.id);
    const pack = packing.find((p) => p.packedById === u.id);
    const blocked = stuck.find((t) => t.assigneeId === u.id);
    const name = { code: seesNames(viewer.role) ? u.code : "–", label: seesNames(viewer.role) ? u.name : ROLES[u.role as RoleCode], role: ROLES[u.role as RoleCode] };
    if (u.onBreak || (!task && !pick && !pack)) {
      const status = u.onBreak ? "On break" : blocked ? "Blocked" : "Available";
      roster.push({ ...name, task: blocked ? `${blocked.type.toLowerCase().replaceAll("_", " ")} raised an exception` : "No active task", location: null, zone: HOME_ZONE[u.role as RoleCode] ?? "AXIS", since: null, lpn: null, equipment: equipment.find((e) => e.assignedUserId === u.id)?.code ?? null, status, updated: null });
      continue;
    }
    const at = task
      ? (["IN_PROGRESS", "TRAVELLING", "AWAITING_CONFIRMATION"].includes(task.status) ? task.toCode : task.fromCode)
      : pick ? pick.location.code : "PACK-1";
    const location = at && known.has(at) ? at : null;
    const zone = (location ? anchorOf(location)?.zone : null) ?? HOME_ZONE[u.role as RoleCode] ?? "AXIS";
    const since = task ? (task.startedAt ?? task.acceptedAt) : (pick?.startedAt ?? pack?.packStartedAt ?? null);
    const touched = task ? [task.createdAt, task.acceptedAt, task.startedAt, task.pickedUpAt, task.pausedAt] : [pick?.startedAt, pack?.packStartedAt];
    const latest = touched.reduce<Date | null>((a, b) => (b && (!a || b > a) ? b : a), null);
    workers.push({
      ...name,
      updated: latest?.toISOString() ?? null,
      task: task ? `${task.type.toLowerCase().replaceAll("_", " ")} ${task.lpnCode ?? task.skuCode ?? ""}`.trim() : pick ? `Picking ${pick.sku.code}` : `Packing ${pack!.code}`,
      location, zone,
      since: since?.toISOString() ?? null,
      lpn: task?.lpnCode ?? null,
      equipment: equipment.find((e) => e.assignedUserId === u.id)?.code ?? task?.equipmentCode ?? null,
      status: task
        ? task.pausedAt || task.status === "AWAITING_CONFIRMATION" ? "Waiting" : task.status === "ASSIGNED" ? "Assigned" : task.status === "TRAVELLING" ? "Travelling" : "Working"
        : pick ? (pick.paused ? "Blocked" : pick.startedAt ? "Working" : "Assigned") : "Working",
    });
    roster.push(workers[workers.length - 1]);
  }
  const profile = (await db.systemMeta.findUnique({ where: { key: "staffing" } }))?.value === "Q4" ? "Q4" : "STANDARD";
  const planned = Object.values(ROSTER[profile]).reduce((a, b) => a + b, 0);
  // The headcount is the roster roles; quality and receiving staff are registered besides it.
  const onShift = users.filter((u) => u.role in ROSTER[profile]).length;
  return { workers, roster, workforce: { planned, onShift, active: workers.length } };
}

async function vehicleStates(db: PrismaClient): Promise<VehicleState[]> {
  const [visits, trips] = await Promise.all([
    db.vehicleVisit.findMany({
      where: { departedAt: null, gateInAt: { not: null }, status: { notIn: ["GATE_OUT", "REJECTED"] } },
      include: { pallets: true, inboundOrder: { include: { supplier: true } }, appointment: true },
    }),
    db.shipment.findMany({
      where: { departedAt: null, OR: [{ gateInAt: { not: null } }, { dockCode: { not: null } }] },
      include: { units: true, carrier: true },
    }),
  ]);
  const returns = await db.returnOrder.findMany({ where: { id: { in: visits.flatMap((v) => (v.returnId ? [v.returnId] : [])) } }, include: { customer: true } });
  const dockOf = (code: string | null) => (code ? DOCKS.find((d) => d.code === code.replace("DOCK-", ""))?.code ?? null : null);
  const inbound = visits.map((v): VehicleState => {
    const back = returns.find((r) => r.id === v.returnId);
    const released = v.dockReleasedAt !== null;
    return {
      id: `visit-${v.id}`, direction: back ? "return" : "inbound", plate: v.plateNo,
      dock: released ? null : dockOf(v.dockCode),
      state: v.status.toLowerCase().replaceAll("_", " "),
      reference: back?.rmaNo ?? v.inboundOrder?.asnNo ?? v.gateCode,
      party: back?.customer?.name ?? v.inboundOrder?.supplier.name ?? null,
      arrivedAt: v.gateInAt?.toISOString() ?? null,
      dockedAt: v.dockedAt?.toISOString() ?? null,
      done: v.pallets.filter((p) => p.receivedAt).length,
      total: v.pallets.length,
      href: `/yard/visit/${v.id}`,
      loadingKg: null,
    };
  });
  const outbound = trips.map((t): VehicleState => {
    const loads = t.units.filter((u) => u.parentId === null);
    return {
      id: `trip-${t.id}`, direction: "outbound", plate: t.plateNo ?? t.shipmentNo,
      dock: dockOf(t.dockCode), state: t.stage.toLowerCase().replaceAll("_", " "),
      reference: t.shipmentNo, party: t.carrier?.name ?? t.routeCode,
      arrivedAt: t.gateInAt?.toISOString() ?? null, dockedAt: t.dockedAt?.toISOString() ?? null,
      done: loads.filter((u) => u.status === "LOADED").length, total: loads.length,
      href: `/outbound/loading?shipment=${t.shipmentNo}`, loadingKg: t.loadWeightKg,
    };
  });
  return [...inbound, ...outbound];
}

async function outboundStates(db: PrismaClient) {
  const [units, staged, conveyor, fault] = await Promise.all([
    db.handlingUnit.findMany({
      where: { kind: "CARTON", status: { in: ["PICKING", "PICKED"] } },
      include: { order: { include: { customer: true, wave: true, shipment: true, lines: { include: { allocations: { include: { location: true } } } } } } },
      orderBy: { id: "asc" },
      take: 60,
    }),
    db.handlingUnit.findMany({
      where: { positionCode: { startsWith: "OUT-" }, parentId: null, status: { in: ["STAGED", "LOADED"] } },
      include: { children: true, shipment: true, order: true },
    }),
    db.equipment.findUnique({ where: { code: "CONV-01" } }),
    db.opsException.findFirst({ where: { kind: "CONVEYOR_FAULT", resolvedAt: null } }),
  ]);
  const cartons = units.map((u): CartonState => {
    const flow = (u.order?.lines ?? []).flatMap((l) => l.allocations).filter((a) => a.method === "UNIT" && a.status !== "RELEASED");
    const open = flow.filter((a) => a.status === "OPEN");
    const stops = new Map<number, CartonState["stops"][number]>();
    for (const a of flow) {
      const rack = Number(/^CF(\d\d)/.exec(a.location.code)?.[1] ?? 0);
      if (!rack) continue;
      const s = stops.get(rack) ?? stops.set(rack, { rack, code: a.location.code, quantity: 0, done: true }).get(rack)!;
      if (a.status === "OPEN") {
        if (s.done) [s.code, s.quantity, s.done] = [a.location.code, 0, false];
        s.quantity += a.quantity;
      } else if (s.done) s.quantity += a.pickedQty;
    }
    return {
      code: u.code, order: u.order?.orderNo ?? "", customer: u.order?.customer.name ?? "", wave: u.order?.wave?.code ?? null,
      status: u.status === "PICKING" ? "picking" : "waiting at packing",
      zones: [...new Set(open.map((a) => a.location.code.slice(0, 4)))].sort(),
      done: flow.length - open.length, total: flow.length,
      destination: u.order?.routeCode ?? null,
      customerCode: u.order?.customer.code ?? "",
      stops: [...stops.values()].sort((a, b) => a.rack - b.rack),
    };
  });
  const positions = staged.map((u) => ({
    position: u.positionCode!, unit: u.code, kind: u.kind, shipment: u.shipment?.shipmentNo ?? null,
    order: u.order?.orderNo ?? null, route: u.shipment?.routeCode ?? u.order?.routeCode ?? null,
    cartons: u.children.length || 1,
    kg: Math.round((u.measuredKg ?? u.expectedKg ?? u.children.reduce((n, c) => n + (c.measuredKg ?? c.expectedKg ?? 0), 0)) || 0),
    ready: u.status === "STAGED",
  }));
  const down = !!fault || (conveyor ? UNAVAILABLE.includes(conveyor.status) : false);
  return { cartons, staged: positions, conveyor: { available: !down, note: down ? (fault?.detail ?? `Conveyor is ${conveyor?.status.toLowerCase()}`) : null } };
}

const daysSince = (from: Date, now: Date) => Math.max(0, Math.floor((now.getTime() - from.getTime()) / 86_400_000));
const words = (v: string) => v.toLowerCase().replaceAll("_", " ");

/** Open holds, returns and vendor claims, each with the record it comes from. */
async function reverseStates(db: PrismaClient, now: Date) {
  const [holds, returns, claims, suppliers, area] = await Promise.all([
    db.qualityHold.findMany({ where: { closedAt: null }, orderBy: { openedAt: "asc" } }),
    db.returnOrder.findMany({ where: { stage: { notIn: RETURN_DONE } }, include: { customer: true }, orderBy: { createdAt: "asc" } }),
    db.supplierClaim.findMany({ where: { status: { notIn: ["CLOSED", "RESOLVED"] } }, include: { lines: true }, orderBy: { createdAt: "asc" } }),
    db.supplier.findMany(),
    rtvArea(db, now),
  ]);
  const codes = holds.flatMap((h) => (h.lpnCode ? [h.lpnCode] : []));
  const [balances, moves] = await Promise.all([
    db.inventoryBalance.findMany({ where: { quantity: { gt: 0 }, lpn: { code: { in: codes } } }, include: { lpn: true, location: true } }),
    db.inventoryTransaction.findMany({ where: { OR: [{ lpn: { code: { in: codes } } }, { toLpn: { code: { in: codes } } }] }, include: { lpn: true, toLpn: true, toLocation: true }, orderBy: { id: "asc" } }),
  ]);
  const supplier = new Map(suppliers.map((x) => [x.id, x.name]));
  const records: ReverseRecord[] = [
    ...holds.map((h): ReverseRecord => {
      const last = moves.filter((m) => m.lpn?.code === h.lpnCode || m.toLpn?.code === h.lpnCode).at(-1);
      return {
        id: `hold-${h.id}`, kind: "Quarantine hold", reference: `QH-${String(h.id).padStart(4, "0")}`, party: h.supplierId ? (supplier.get(h.supplierId) ?? null) : null,
        status: words(h.status), condition: h.condition === "DAMAGED" ? "damaged" : "held", ageDays: daysSince(h.openedAt, now), quantity: h.quantity,
        location: balances.find((b) => b.lpn?.code === h.lpnCode)?.location.code ?? null, reason: h.reason,
        lastMovement: last ? `last moved to ${last.toLocation.code} on ${last.occurredAt.toISOString().slice(0, 10)}` : null, href: `/returns/quarantine?hold=${h.id}`,
      };
    }),
    ...returns.map((r): ReverseRecord => ({
      id: `return-${r.id}`, kind: "Customer return", reference: r.rmaNo, party: r.customer?.name ?? null, status: words(r.stage), condition: "returned",
      ageDays: daysSince(r.createdAt, now), quantity: null, location: null, reason: r.orderNo ? `${r.reason} (order ${r.orderNo}${r.shipmentNo ? `, shipment ${r.shipmentNo}` : ""})` : r.reason,
      lastMovement: null, href: `/returns/case/${r.rmaNo}`,
    })),
    ...claims.map((c): ReverseRecord => ({
      id: `claim-${c.id}`, kind: "Vendor return claim", reference: c.code, party: supplier.get(c.supplierId) ?? null, status: words(c.status), condition: "held",
      ageDays: daysSince(c.createdAt, now), quantity: c.lines.reduce((n, l) => n + l.quantity, 0), location: null, reason: c.supplierRef ? `RMA ${c.supplierRef}` : "No supplier reference yet",
      lastMovement: null, href: `/returns/rma/${c.code}`,
    })),
  ];
  const rtv: RtvState = {
    areaM2: area.areaM2, usedM2: area.usedM2, utilisationPct: area.utilisationPct,
    suppliers: area.groups.filter((g) => g.items.length).map((g) => ({
      name: g.supplier.name, pallets: g.pallets, palletEquivalents: g.equivalents, oldestDays: g.oldestDays, ready: g.ready,
      collection: g.collection ? words(g.collection.status) : null,
    })),
  };
  return { records, rtv };
}

async function zoneStates(db: PrismaClient, now: Date, locations: LocationState[]): Promise<ZoneState[]> {
  const tasks = await db.task.findMany({ where: { status: { in: ["OPEN", ...ACTIVE_TASK, "EXCEPTION"] } } });
  const zones = new Map<string, ZoneState>();
  const at = (code: string) => zones.get(code) ?? zones.set(code, { code, openTasks: 0, waiting: 0, oldestMinutes: null }).get(code)!;
  for (const t of tasks) {
    const code = (t.fromCode && anchorOf(t.fromCode)?.zone) || (t.toCode && anchorOf(t.toCode)?.zone) || (t.type === "PACK" ? "PACK" : null);
    if (!code) continue;
    const z = at(code);
    z.openTasks++;
    const age = minutesBetween(t.createdAt, now);
    if (age !== null && age >= 0) z.oldestMinutes = Math.max(z.oldestMinutes ?? 0, age);
  }
  // Stock that is waiting for its next step.
  for (const l of locations) {
    const zone = anchorOf(l.code)?.zone;
    if (zone && (l.statuses.includes("AWAITING_PUTAWAY") || l.statuses.includes("PACKING") || l.statuses.includes("AWAITING_STAGING"))) at(zone).waiting++;
  }
  return [...zones.values()];
}

async function exceptionStates(db: PrismaClient, now: Date): Promise<ExceptionState[]> {
  const alerts = await openExceptions(db, now);
  const codes = alerts.map((a) => a.entity);
  const [lpns, locations, equipment] = await Promise.all([
    db.inventoryBalance.findMany({ where: { lpn: { code: { in: codes } } }, include: { lpn: true, location: true } }),
    db.location.findMany({ where: { code: { in: codes } }, select: { code: true } }),
    db.equipment.findMany({ where: { code: { in: codes } } }),
  ]);
  const byDepartment: Record<string, string> = {
    "Quality control": "QUARANTINE", Picking: "PICK", Packing: "PACK", Dispatch: "OUTBOUND", Replenishment: "PICK",
    Inbound: "INBOUND", Receiving: "INBOUND", Yard: "YARD", "Inventory control": "RESERVE",
  };
  return alerts.map((a) => {
    const location = locations.find((l) => l.code === a.entity)?.code ?? lpns.find((b) => b.lpn?.code === a.entity)?.location.code ?? null;
    const device = equipment.find((e) => e.code === a.entity);
    const zone = (location ? anchorOf(location)?.zone : null)
      ?? (device ? (device.code === "CONV-01" ? "CONVEYOR" : device.type === "Reach truck" ? "AXIS" : "CHARGING") : null)
      ?? byDepartment[a.department] ?? null;
    return { id: a.id, severity: a.severity, title: a.title, entity: a.entity, zone: zone && zoneByCode(zone) ? zone : null, location, href: a.href };
  });
}

export async function movesSince(db: PrismaClient, sinceId: number, take = 40) {
  const rows = await db.inventoryTransaction.findMany({
    where: { id: { gt: sinceId } },
    include: { fromLocation: true, toLocation: true, sku: true, lpn: true, toLpn: true },
    orderBy: { id: "desc" },
    take,
  });
  return rows.reverse().map((t) => ({
    id: t.id, type: t.type, at: t.occurredAt.toISOString(), from: t.fromLocation.code, to: t.toLocation.code,
    lpn: t.toLpn?.code ?? t.lpn?.code ?? null, sku: t.sku.code, quantity: t.quantity, uom: t.uom,
  }));
}

export async function twinSnapshot(db: PrismaClient, options: SnapshotOptions): Promise<TwinSnapshot> {
  const { now, viewer } = options;
  const locations = await locationStates(db, now, options.pickDays);
  const [equipment, people, vehicles, outbound, zones, exceptions, last, progress, total, reverse, skus] = await Promise.all([
    equipmentStates(db, viewer),
    workerStates(db, viewer),
    vehicleStates(db),
    outboundStates(db),
    zoneStates(db, now, locations),
    exceptionStates(db, now),
    db.inventoryTransaction.findFirst({ orderBy: { id: "desc" }, select: { id: true } }),
    db.allocation.aggregate({ where: { status: { not: "RELEASED" }, line: { outboundOrder: { releasedAt: { not: null }, dispatchedAt: null, stage: { not: "CANCELLED" } } } }, _sum: { quantity: true, pickedQty: true } }),
    db.location.count({ where: { type: "RESERVE" } }),
    reverseStates(db, now),
    db.sku.findMany({ select: { code: true, family: true } }),
  ]);
  const highWater = last?.id ?? 0;
  const moves = await movesSince(db, Math.max(0, highWater - 40));
  const docks = (prefix: string) => new Set(vehicles.filter((v) => v.dock?.startsWith(prefix)).map((v) => v.dock)).size;
  return {
    generatedAt: new Date().toISOString(),
    clock: now.toISOString(),
    mode: options.mode,
    modeLabel: options.modeLabel,
    engine: options.engine,
    highWater,
    locations,
    equipment,
    workers: people.workers,
    roster: people.roster,
    products: Object.fromEntries(skus.map((x) => [x.code, x.family])),
    reverse: reverse.records,
    rtv: reverse.rtv,
    workforce: people.workforce,
    vehicles,
    cartons: outbound.cartons,
    conveyor: outbound.conveyor,
    staged: outbound.staged,
    exceptions,
    zones,
    moves,
    kpi: {
      reserveOccupied: locations.filter((l) => l.type === "RESERVE" && l.pieces + l.coils > 0).length,
      reserveTotal: total,
      inboundDocks: docks("I"),
      outboundDocks: docks("O"),
      workers: people.workers.length,
      equipment: equipment.filter((e) => e.status === "Assigned" || e.status === "Operating" || e.task).length,
      orderProgressPct: progress._sum.quantity ? Math.round(((progress._sum.pickedQty ?? 0) / progress._sum.quantity) * 100) : null,
      critical: exceptions.filter((e) => e.severity === "critical").length,
    },
  };
}
