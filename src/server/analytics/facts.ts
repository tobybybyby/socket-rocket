/**
 * The two sources of analytics facts. The application records are read in a handful of queries and
 * mapped to the common shapes; the synthetic history is generated once a day and kept in memory.
 */
import { inFleet, FLEET } from "../../config/fleet";
import { generateHistory } from "../../domain/analytics/history";
import { HOUR, type Activity, type DayFact, type Employee, type Facts, type Source, type Stage } from "../../domain/analytics/core";
import { ROSTER, type StaffProfile } from "../../domain/control";
import { DAY_MS, dayStart, isoDay } from "../../domain/period";
import type { PrismaClient } from "../../generated/prisma/client";

const PRIMARY: Record<string, { primary: Stage; secondary: Stage[]; equipment: string[]; zone: string }> = {
  PICKER: { primary: "pick-flow", secondary: ["pick-carton", "pick-wire", "replenishment", "count"], equipment: ["Low-level order picker"], zone: "PICK" },
  PACKING_VAS_OPERATOR: { primary: "packing", secondary: ["kitting", "final-qc"], equipment: [], zone: "PACK" },
  DISPATCH_OFFICER: { primary: "loading", secondary: ["staging"], equipment: ["Electric pallet truck"], zone: "OUTBOUND" },
  FORKLIFT_OPERATOR: { primary: "putaway", secondary: ["replenishment", "unloading"], equipment: ["Reach truck", "Electric pallet truck"], zone: "RESERVE" },
  RECEIVING_OPERATOR: { primary: "unloading", secondary: ["putaway", "returns"], equipment: ["Electric pallet truck"], zone: "INBOUND" },
  QC_INSPECTOR: { primary: "qc", secondary: ["returns"], equipment: [], zone: "INBOUND" },
};

/**
 * Who exists and who is in the rostered 14 or 18. Extra qualifications are a demonstration
 * assumption: every fourth picker also receives and inspects, and one picker is the relief
 * forklift driver inside the headcount.
 */
export async function employees(db: PrismaClient, historyRoster?: StaffProfile): Promise<Employee[]> {
  const users = await db.user.findMany({ orderBy: { code: "asc" } });
  const profile = historyRoster ?? (((await db.systemMeta.findUnique({ where: { key: "staffProfile" } }))?.value as StaffProfile) || "STANDARD");
  const taken: Record<string, number> = {};
  let pickerNo = 0;
  return users.filter((u) => u.directLabour).map((u) => {
    const base = PRIMARY[u.role] ?? PRIMARY.PICKER;
    const secondary = [...base.secondary];
    const equipment = [...base.equipment];
    if (u.role === "PICKER") {
      pickerNo++;
      if (pickerNo % 4 === 0) secondary.push("unloading", "qc", "putaway");
      if (pickerNo === 10) {
        secondary.push("putaway");
        equipment.push("Reach truck");
      }
    }
    const wanted = ROSTER[profile][u.role] ?? 0;
    const eligible = u.active && (historyRoster ? true : u.onShift);
    const rostered = eligible && (taken[u.role] ?? 0) < wanted;
    if (rostered) taken[u.role] = (taken[u.role] ?? 0) + 1;
    return { code: u.code, name: u.name, role: u.role, primary: base.primary, secondary, equipment, zone: base.zone, rostered, active: u.active };
  });
}

const TASK_STAGE: Record<string, Stage> = { PUTAWAY: "putaway", REPLENISHMENT: "replenishment", PICK: "pick-flow", PACK: "packing", KIT: "kitting", COUNT: "count", LOAD: "loading", UNLOAD: "unloading", MOVE: "support", QC: "qc" };
const METHOD_STAGE: Record<string, Stage> = { CARTON: "pick-carton", UNIT: "pick-flow", COIL: "pick-wire", KIT: "kitting", COMPONENT: "kitting", PALLET: "loading" };

/** Time-weighted reserve occupancy per day, from one pass over the ledger. */
export async function occupancyByDay(db: PrismaClient, from: number, now: number): Promise<Map<string, { avg: number; peak: number }>> {
  const [txs, reserve] = await Promise.all([
    db.inventoryTransaction.findMany({ orderBy: [{ occurredAt: "asc" }, { id: "asc" }], select: { occurredAt: true, quantity: true, fromLocationId: true, toLocationId: true } }),
    db.location.findMany({ where: { type: "RESERVE" }, select: { id: true } }),
  ]);
  const ids = new Set(reserve.map((l) => l.id));
  const held = new Map<number, number>();
  let occupied = 0;
  let i = 0;
  const apply = () => {
    const t = txs[i++];
    for (const [id, delta] of [[t.fromLocationId, -t.quantity], [t.toLocationId, t.quantity]] as const) {
      if (!ids.has(id)) continue;
      const before = held.get(id) ?? 0;
      held.set(id, before + delta);
      if (before <= 0 && before + delta > 0) occupied++;
      else if (before > 0 && before + delta <= 0) occupied--;
    }
  };
  const out = new Map<string, { avg: number; peak: number }>();
  if (!txs.length) return out;
  const first = Math.max(dayStart(txs[0].occurredAt.getTime()), dayStart(from));
  while (i < txs.length && txs[i].occurredAt.getTime() < first) apply();
  for (let day = first; day < now; day += DAY_MS) {
    const end = Math.min(day + DAY_MS, now);
    let at = day;
    let area = 0;
    let peak = occupied;
    while (i < txs.length && txs[i].occurredAt.getTime() < end) {
      const t = txs[i].occurredAt.getTime();
      area += occupied * (t - at);
      at = t;
      apply();
      peak = Math.max(peak, occupied);
    }
    area += occupied * (end - at);
    out.set(isoDay(day), { avg: area / (end - day), peak });
  }
  return out;
}

export async function recordedFacts(db: PrismaClient, now: Date): Promise<Facts> {
  const t = now.getTime();
  const [people, users, tasks, labour, picks, cartons, kits, orders, lineCounts, pallets, visits, equipment, downtime, holds, counts, returns, occupancy, schedule, inbound, shipped] = await Promise.all([
    employees(db),
    db.user.findMany({ select: { id: true, code: true } }),
    db.task.findMany(),
    db.labourActivity.findMany(),
    db.allocation.findMany({ where: { startedAt: { not: null } }, include: { sku: { select: { code: true } } } }),
    db.handlingUnit.findMany({ where: { kind: "CARTON", packStartedAt: { not: null } } }),
    db.kitWorkOrder.findMany(),
    db.outboundOrder.findMany({ where: { stage: { not: "CANCELLED" }, confirmedAt: { not: null } }, include: { lines: { select: { orderedQty: true, shippedQty: true } } } }),
    db.outboundLine.count(),
    db.inboundPallet.findMany(),
    db.vehicleVisit.findMany(),
    db.equipment.findMany({ where: inFleet, orderBy: { code: "asc" } }),
    db.equipmentDowntime.findMany(),
    db.qualityHold.findMany(),
    db.cycleCountLine.findMany({ where: { countedQty: { not: null } }, include: { cycleCount: true, sku: { select: { code: true } } } }),
    db.returnOrder.findMany({ include: { lines: true } }),
    occupancyByDay(db, t - 366 * DAY_MS, t),
    db.scheduleAssignment.findMany(),
    db.inventoryTransaction.findMany({ where: { type: "RECEIPT", reversedBy: null }, select: { occurredAt: true, toLpnId: true } }),
    db.inventoryTransaction.findMany({ where: { type: "SHIP", reversedBy: null }, select: { occurredAt: true, lpnId: true } }),
  ]);
  void lineCounts;
  const code = new Map(users.map((u) => [u.id, u.code]));
  const activities: Activity[] = [];
  const seen = new Set<string>();
  /** The same person, stage and interval recorded twice is one piece of work. */
  const add = (a: Omit<Activity, "day">) => {
    const key = `${a.user}|${a.stage}|${a.start}|${a.end}`;
    if (a.quantity && seen.has(key) && a.stage !== "pick-flow" && a.stage !== "pick-carton" && a.stage !== "pick-wire") return;
    seen.add(key);
    activities.push({ ...a, day: isoDay(a.start) });
  };
  for (const task of tasks) {
    if (!task.startedAt || !task.assigneeId) continue;
    const stage = TASK_STAGE[task.type] ?? "support";
    const start = task.startedAt.getTime();
    // Paused minutes are taken out of the duration; the record does not say when the pause was.
    const end = task.completedAt ? Math.max(start, task.completedAt.getTime() - task.pausedMinutes * 60_000) : null;
    const outcome = task.status === "CANCELLED" ? "Cancelled" : !task.completedAt ? "Open" : task.exceptionNote ? "Exception" : "Done";
    add({ id: `T${task.id}`, ref: `Task ${task.id}`, user: code.get(task.assigneeId)!, stage, category: "direct", start, end, queuedAt: task.createdAt.getTime(), quantity: outcome === "Done" ? 1 : 0, unit: stage === "replenishment" ? "movements" : "pallets", sku: task.skuCode ?? undefined, equipment: task.equipmentCode ?? undefined, outcome, reason: task.exceptionNote ?? undefined });
  }
  for (const l of labour) {
    const stage: Stage = /put/i.test(l.activity) ? "putaway" : /refill|replen/i.test(l.activity) ? "replenishment" : /count/i.test(l.activity) ? "count" : /pack/i.test(l.activity) ? "packing" : /load/i.test(l.activity) ? "loading" : "support";
    add({ id: `L${l.id}`, ref: `Activity ${l.id}`, user: code.get(l.userId)!, stage, category: "direct", start: l.startedAt.getTime(), end: l.endedAt?.getTime() ?? null, quantity: l.units ? 1 : 0, unit: stage === "replenishment" ? "movements" : "pallets", outcome: l.endedAt ? "Done" : "Open" });
  }
  for (const p of picks) {
    if (!p.assigneeId) continue;
    const stage = METHOD_STAGE[p.method] ?? "pick-flow";
    add({ id: `A${p.id}`, ref: `PT-${p.id}`, user: code.get(p.assigneeId)!, stage, category: "direct", start: p.startedAt!.getTime(), end: p.completedAt?.getTime() ?? null, queuedAt: p.createdAt.getTime(), quantity: p.status === "PICKED" ? 1 : 0, unit: stage === "kitting" ? "kits" : "lines", sku: p.sku.code, outcome: p.status === "PICKED" ? "Done" : p.status === "RELEASED" ? "Cancelled" : "Open" });
  }
  for (const c of cartons) {
    if (!c.packedById) continue;
    add({ id: `H${c.id}`, ref: c.code, user: code.get(c.packedById)!, stage: "packing", category: "direct", start: c.packStartedAt!.getTime(), end: c.packedAt?.getTime() ?? null, queuedAt: c.pickedAt?.getTime(), quantity: c.packedAt ? 1 : 0, unit: "cartons", outcome: c.packedAt ? "Done" : "Open" });
  }
  for (const k of kits) {
    if (!k.assigneeId || !k.startedAt) continue;
    add({ id: `K${k.id}`, ref: k.code, user: code.get(k.assigneeId)!, stage: "kitting", category: "direct", start: k.startedAt.getTime(), end: k.completedAt?.getTime() ?? null, quantity: k.completedAt ? k.quantity : 0, unit: "kits", outcome: k.completedAt ? "Done" : "Open" });
  }
  for (const p of pallets) {
    if (!p.inspectorId || !p.qcStartedAt) continue;
    add({ id: `Q${p.id}`, ref: p.code, user: code.get(p.inspectorId)!, stage: "qc", category: "direct", start: p.qcStartedAt.getTime(), end: p.qcCompletedAt?.getTime() ?? null, queuedAt: p.receivedAt?.getTime(), quantity: p.qcCompletedAt ? 1 : 0, unit: "pallets", outcome: p.qcCompletedAt ? "Done" : "Open" });
  }
  // Unloading belongs to the dock and its crew: each crew member records the time, the pallets are shared.
  for (const v of visits) {
    if (!v.unloadStartedAt || !v.crew) continue;
    const crew = v.crew.split(",").map((c) => c.trim()).filter(Boolean);
    const unloaded = pallets.filter((p) => p.visitId === v.id).length;
    for (const member of crew) add({ id: `V${v.id}-${member}`, ref: v.plateNo, user: member, stage: "unloading", category: "direct", start: v.unloadStartedAt.getTime(), end: v.unloadEndedAt?.getTime() ?? null, queuedAt: v.dockedAt?.getTime(), quantity: v.unloadEndedAt ? unloaded / crew.length : 0, unit: "pallets", equipment: v.equipmentCode ?? undefined, outcome: v.unloadEndedAt ? "Done" : "Open" });
  }

  const queued: Partial<Record<Stage, number>> = {};
  for (const task of tasks) {
    if (task.startedAt || task.status === "DONE" || task.status === "CANCELLED") continue;
    const stage = TASK_STAGE[task.type] ?? "support";
    queued[stage] = (queued[stage] ?? 0) + 1;
  }

  const roster = people.filter((p) => p.rostered);
  const days = [...new Set([...activities.map((a) => a.day), isoDay(t), ...schedule.map((s) => s.day)])].sort();
  // No attendance is recorded: the scheduled time is the planned day of the roster (assumption).
  const shifts = days.flatMap((day) => {
    const at = Date.parse(`${day}T00:00:00+07:00`);
    const workers = new Set([...roster.map((p) => p.code), ...activities.filter((a) => a.day === day).map((a) => a.user)]);
    return [...workers].map((user) => ({ day, user, start: at + 7 * HOUR, end: at + 16 * HOUR }));
  });

  const bucket = (rows: { occurredAt: Date; key: number | null }[]) => {
    const out = new Map<string, Set<number | null>>();
    for (const r of rows) (out.get(isoDay(r.occurredAt.getTime())) ?? out.set(isoDay(r.occurredAt.getTime()), new Set()).get(isoDay(r.occurredAt.getTime()))!).add(r.key);
    return out;
  };
  const inPallets = bucket(inbound.map((r) => ({ occurredAt: r.occurredAt, key: r.toLpnId })));
  const outPallets = bucket(shipped.map((r) => ({ occurredAt: r.occurredAt, key: r.lpnId })));
  const dayKeys = new Set([...occupancy.keys(), ...inPallets.keys(), ...outPallets.keys()]);
  const dayFacts: DayFact[] = [...dayKeys].sort().map((day) => ({
    day, at: Date.parse(`${day}T00:00:00+07:00`), reserveAvg: occupancy.get(day)?.avg ?? null, reservePeak: occupancy.get(day)?.peak ?? null,
    inboundStagingPeak: null, outboundStagingPeak: null, rtvM2: null, inboundPallets: inPallets.get(day)?.size ?? 0, outboundPallets: outPallets.get(day)?.size ?? 0, plannedOrders: orders.filter((o) => isoDay(o.dueAt.getTime()) === day).length,
  }));

  const kind = new Map(equipment.map((e) => [e.id, e]));
  return {
    source: "recorded",
    now: t,
    queued,
    employees: people,
    shifts,
    activities: activities.filter((a) => a.start <= t),
    orders: orders.map((o) => ({
      id: o.orderNo, day: isoDay(o.dueAt.getTime()), lines: o.lines.length, orderedAt: o.orderedAt.getTime(), dueAt: o.dueAt.getTime(), pickedAt: o.pickedAt?.getTime(), packedAt: o.packedAt?.getTime(), stagedAt: o.stagedAt?.getTime(),
      dispatchedAt: o.dispatchedAt?.getTime(), deliveredAt: o.deliveredAt?.getTime(), inFull: o.lines.every((l) => l.shippedQty >= l.orderedQty),
    })),
    days: dayFacts,
    equipment: equipment.map((e) => ({ code: e.code, type: e.type, spare: e.type === "Reach truck" && Number(e.code.split("-")[1]) > FLEET.reachTrucksActive })),
    downtime: downtime.flatMap((d) => {
      const e = kind.get(d.equipmentId);
      if (!e) return [];
      const until = d.endedAt?.getTime() ?? t;
      const touched = tasks.filter((x) => x.equipmentCode === e.code && x.createdAt.getTime() <= until && (x.completedAt?.getTime() ?? t) >= d.startedAt.getTime());
      return [{ equipment: e.code, category: d.category as "FAILURE", start: d.startedAt.getTime(), end: d.endedAt?.getTime() ?? null, reason: d.reason, tasks: touched.length, orders: 0 }];
    }),
    quality: [
      ...pallets.filter((p) => p.qcCompletedAt).map((p) => ({ day: isoDay(p.qcCompletedAt!.getTime()), at: p.qcCompletedAt!.getTime(), kind: "inspection" as const, quantity: 1, bad: p.heldQty > 0 ? 1 : 0, attributable: p.heldQty > 0 ? ("supplier" as const) : null, ref: p.code })),
      ...holds.map((h) => ({ day: isoDay(h.openedAt.getTime()), at: h.openedAt.getTime(), kind: "defect" as const, quantity: h.quantity, bad: h.quantity, attributable: h.defectSource === "SUPPLIER" ? ("supplier" as const) : h.defectSource === "WAREHOUSE" ? ("warehouse" as const) : h.defectSource === "CUSTOMER" ? ("customer" as const) : null, ref: h.lpnCode ?? `Hold ${h.id}`, sku: h.skuCode })),
      ...counts.map((c) => ({ day: isoDay((c.cycleCount.submittedAt ?? c.cycleCount.createdAt).getTime()), at: (c.cycleCount.submittedAt ?? c.cycleCount.createdAt).getTime(), kind: "count" as const, quantity: 1, bad: c.countedQty! + c.movedQty === c.systemQty ? 0 : 1, attributable: "warehouse" as const, ref: c.cycleCount.countNo, sku: c.sku.code })),
      ...returns.map((r) => ({ day: isoDay(r.createdAt.getTime()), at: r.createdAt.getTime(), kind: "return" as const, quantity: r.lines.length, bad: 0, attributable: "customer" as const, ref: r.rmaNo })),
    ],
  };
}

const cache = new Map<string, Facts>();

/** Generated once per hour of the clock and kept: the same seed always gives the same records. */
export async function historyFacts(db: PrismaClient, now: Date): Promise<Facts> {
  const hour = Math.floor(now.getTime() / HOUR) * HOUR;
  const people = await employees(db, "Q4");
  const key = `${hour}|${people.map((p) => p.code + (p.rostered ? 1 : 0)).join()}`;
  let facts = cache.get(key);
  if (!facts) {
    cache.clear();
    cache.set(key, (facts = generateHistory(people, hour)));
  }
  return facts;
}

export const factsFor = (source: Source, db: PrismaClient, now: Date) => (source === "history" ? historyFacts(db, now) : recordedFacts(db, now));
export { dayStart };
