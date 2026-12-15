/** Read models for the yard and inbound screens. Every figure comes from recorded timestamps. */
import type { PrismaClient } from "../../generated/prisma/client";
import { DAY_MS, dayStart, hourOf, isoDay } from "../../domain/period";
import { duration, INBOUND, INBOUND_DOCKS, minutesBetween } from "../../domain/inbound";
import { DOCKS } from "../../config/layout";

export const average = (values: (number | null)[]) => {
  const known = values.filter((v): v is number => v !== null);
  return { value: known.length ? Math.round((known.reduce((a, b) => a + b, 0) / known.length) * 10) / 10 : null, n: known.length };
};

const visitInclude = {
  inboundOrder: { include: { supplier: true, lines: { include: { sku: true } } } },
  appointment: true,
  pallets: true,
} as const;

export function visits(db: PrismaClient) {
  return db.vehicleVisit.findMany({ include: visitInclude, orderBy: { id: "desc" }, take: 500 });
}
export type Visit = Awaited<ReturnType<typeof visits>>[number];

export function visitById(db: PrismaClient, id: number) {
  return db.vehicleVisit.findUnique({ where: { id }, include: visitInclude });
}

export const onSite = (v: Visit) => v.status !== "GATE_OUT" && v.status !== "REJECTED";
export const expectedPallets = (v: Visit) => v.inboundOrder?.lines.reduce((n, l) => n + l.expectedPallets, 0) ?? 0;
export const unloadedPallets = (v: Visit) => v.pallets.filter((p) => !p.parentId).length;

export function expectedCompletion(v: Visit) {
  if (!v.unloadStartedAt) return null;
  return new Date(v.unloadStartedAt.getTime() + ((expectedPallets(v) / INBOUND.unloadPalletsPerHour) * 60 + v.pausedMinutes) * 60_000);
}

export type DockStatus = "Available" | "Reserved" | "Awaiting vehicle" | "Docking" | "Unloading" | "Documentation" | "Delayed" | "Blocked" | "Maintenance";

export interface DockView {
  code: string;
  purpose: string;
  operational: boolean;
  status: DockStatus;
  visit: Visit | null;
  appointment: { id: number; startsAt: Date; asnNo: string | null; supplier: string | null } | null;
  delay: string | null;
}

export async function dockBoard(db: PrismaClient, now: Date): Promise<DockView[]> {
  const today = dayStart(now.getTime());
  const [all, doors, appointments] = await Promise.all([
    db.vehicleVisit.findMany({ where: { dockReleasedAt: null, dockCode: { not: null }, status: { notIn: ["GATE_OUT", "REJECTED"] } }, include: visitInclude }),
    db.location.findMany({ where: { type: "DOCK" } }),
    db.dockAppointment.findMany({
      where: { status: "BOOKED", startsAt: { gte: new Date(today), lt: new Date(today + DAY_MS) }, visits: { none: {} } },
      include: { inboundOrder: { include: { supplier: true } } },
      orderBy: { startsAt: "asc" },
    }),
  ]);
  return DOCKS.map((dock) => {
    const door = doors.find((d) => d.code === `DOCK-${dock.code}`);
    const visit = all.find((v) => v.dockCode === dock.code) ?? null;
    const next = appointments.find((a) => a.dockCode === dock.code) ?? null;
    const operational = (INBOUND_DOCKS as readonly string[]).includes(dock.code);
    let status: DockStatus = "Available";
    let delay: string | null = null;
    if (door?.blocked) {
      status = door.maintenance ? "Maintenance" : "Blocked";
      delay = door.blockReason;
    } else if (visit) {
      status = visit.status === "UNLOADING" ? "Unloading" : visit.status === "DOCUMENTATION" || visit.status === "DOCUMENTED" ? "Documentation" : "Docking";
      const due = expectedCompletion(visit);
      if (visit.pausedAt) {
        status = "Delayed";
        delay = visit.delayReason;
      } else if (visit.status === "UNLOADING" && due && now > due) {
        status = "Delayed";
        delay = `Past expected completion by ${duration(minutesBetween(due, now))}`;
      } else delay = visit.delayReason;
    } else if (next) {
      const late = minutesBetween(next.startsAt, now)!;
      if (late >= 0) status = "Awaiting vehicle";
      else if (late >= -INBOUND.slotMinutes) status = "Reserved";
      if (late > INBOUND.lateMinutes) delay = `Vehicle ${duration(late)} overdue`;
    }
    return {
      code: dock.code,
      purpose: dock.role,
      operational,
      status,
      visit,
      delay,
      appointment: next && { id: next.id, startsAt: next.startsAt, asnNo: next.inboundOrder?.asnNo ?? null, supplier: next.inboundOrder?.supplier.name ?? null },
    };
  });
}

export function waitingQueue(all: Visit[]) {
  return all
    .filter((v) => v.status === "WAITING" || v.status === "ARRIVED" || v.status === "UNVERIFIED")
    .sort((a, b) => a.priority - b.priority || (a.checkedInAt ?? a.gateInAt!).getTime() - (b.checkedInAt ?? b.gateInAt!).getTime());
}

/** The first free inbound dock, preferring the booked one. */
export function suggestedDock(v: Visit, board: DockView[]) {
  const free = board.filter((d) => d.operational && !d.visit && d.status !== "Blocked" && d.status !== "Maintenance").map((d) => d.code);
  return free.includes(v.appointment?.dockCode ?? "") ? v.appointment!.dockCode : (free[0] ?? null);
}

const arrivalDelay = (v: Visit) => (v.appointment ? minutesBetween(v.appointment.startsAt, v.gateInAt) : null);
export const onTime = (v: Visit) => (arrivalDelay(v) ?? 0) <= INBOUND.lateMinutes;

export async function yardMeasures(db: PrismaClient, now: Date) {
  const today = dayStart(now.getTime());
  const [all, appointments, board] = await Promise.all([
    visits(db),
    db.dockAppointment.findMany({
      where: { status: { not: "CANCELLED" }, startsAt: { gte: new Date(today), lt: new Date(today + DAY_MS) } },
      include: { visits: true },
    }),
    dockBoard(db, now),
  ]);
  const real = all.filter((v) => v.status !== "REJECTED");
  const late = appointments.filter((a) =>
    a.visits.length ? (minutesBetween(a.startsAt, a.visits[0].gateInAt) ?? 0) > INBOUND.lateMinutes : minutesBetween(a.startsAt, now)! > INBOUND.lateMinutes,
  );
  return {
    all,
    board,
    expectedToday: appointments.length,
    arrivedToday: appointments.filter((a) => a.visits.length).length,
    onSite: all.filter(onSite).length,
    waiting: waitingQueue(all).length,
    activeDocks: board.filter((d) => d.operational && d.visit).length,
    waitTime: average(real.map((v) => minutesBetween(v.checkedInAt, v.dockedAt))),
    turnaround: average(real.filter((v) => v.status === "GATE_OUT").map((v) => minutesBetween(v.gateInAt, v.departedAt))),
    delayed: late.length,
  };
}

// ── Inbound ──

export function inboundPallets(db: PrismaClient) {
  return db.inboundPallet.findMany({
    include: { line: { include: { sku: true, inboundOrder: { include: { supplier: true } } } }, visit: true },
    orderBy: { id: "desc" },
    take: 2000,
  });
}
export type Pallet = Awaited<ReturnType<typeof inboundPallets>>[number];

export function putawayTasks(db: PrismaClient) {
  return db.task.findMany({ where: { type: "PUTAWAY" }, include: { assignee: true }, orderBy: [{ priority: "asc" }, { id: "asc" }], take: 500 });
}
export type PutawayTask = Awaited<ReturnType<typeof putawayTasks>>[number];

/** Pass rate in carton equivalents, so coils and pieces are never added together. */
export function passRate(pallets: Pallet[]) {
  const done = pallets.filter((p) => p.inspectedQty);
  const cartons = (p: Pallet, n: number) => n / p.line.sku.unitsPerCarton;
  const inspected = done.reduce((s, p) => s + cartons(p, p.inspectedQty!), 0);
  const passed = done.reduce((s, p) => s + cartons(p, p.acceptedQty), 0);
  return { value: inspected ? Math.round((passed / inspected) * 1000) / 10 : null, n: done.length };
}

export function shipmentDockToStock(all: Visit[]) {
  return average(
    all.map((v) => {
      const accepted = v.pallets.filter((p) => p.acceptedQty > 0);
      if (!v.dockedAt || !accepted.length || accepted.some((p) => !p.availableAt) || v.pallets.some((p) => p.qcStatus === "PENDING" || p.qcStatus === "IN_PROGRESS")) return null;
      return minutesBetween(v.dockedAt, new Date(Math.max(...accepted.map((p) => p.availableAt!.getTime()))));
    }),
  );
}

export interface Stage {
  key: string;
  label: string;
  unit: "vehicles" | "pallets";
  href: string;
  wip: number;
  doneToday: number;
  waiting: ReturnType<typeof average>;
  processing: ReturnType<typeof average>;
}

export async function inboundMeasures(db: PrismaClient, now: Date) {
  const today = dayStart(now.getTime());
  const isToday = (d: Date | null) => !!d && d.getTime() >= today && d.getTime() <= now.getTime();
  const [all, pallets, tasks, appointments, staged, exceptions] = await Promise.all([
    visits(db),
    inboundPallets(db),
    putawayTasks(db),
    db.dockAppointment.findMany({ where: { status: { not: "CANCELLED" } }, include: { visits: true, inboundOrder: { include: { supplier: true } } } }),
    db.location.findMany({ where: { type: "INBOUND_STAGING" }, include: { balances: true } }),
    db.opsException.findMany({ where: { resolvedAt: null }, orderBy: { openedAt: "desc" } }),
  ]);
  const real = all.filter((v) => v.status !== "REJECTED");
  const reservedSpots = new Set(pallets.filter((p) => !p.receivedAt && p.stagingCode).map((p) => p.stagingCode));
  const occupied = staged.filter((s) => s.balances.length || reservedSpots.has(s.code)).length;
  const awaitingQc = pallets.filter((p) => p.receivedAt && (p.qcStatus === "PENDING" || p.qcStatus === "IN_PROGRESS"));
  const openTasks = tasks.filter((t) => t.status !== "DONE" && t.status !== "CANCELLED");
  const availablePallets = pallets.filter((p) => isToday(p.availableAt));
  const count = <T,>(rows: T[], keep: (row: T) => boolean) => rows.filter(keep).length;
  const booked = appointments.filter((a) => a.status === "BOOKED" && !a.visits.length);

  const stages: Stage[] = [
    {
      key: "scheduled", label: "Scheduled", unit: "vehicles", href: "/yard/calendar", wip: booked.length,
      doneToday: count(real, (v) => isToday(v.gateInAt)), waiting: average([]), processing: average([]),
    },
    {
      key: "gate", label: "Gate", unit: "vehicles", href: "/yard/vehicles", wip: count(all, (v) => v.status === "ARRIVED" || v.status === "UNVERIFIED"),
      doneToday: count(real, (v) => isToday(v.checkedInAt)), waiting: average([]), processing: average(real.map((v) => minutesBetween(v.gateInAt, v.checkedInAt))),
    },
    {
      key: "dock", label: "Dock", unit: "vehicles", href: "/yard/board", wip: count(all, (v) => ["WAITING", "DOCK_ASSIGNED", "DOCKED"].includes(v.status)),
      doneToday: count(real, (v) => isToday(v.dockedAt)), waiting: average(real.map((v) => minutesBetween(v.checkedInAt, v.dockedAt))), processing: average([]),
    },
    {
      key: "unloading", label: "Unloading", unit: "vehicles", href: "/yard/board", wip: count(all, (v) => v.status === "UNLOADING"),
      doneToday: count(real, (v) => isToday(v.unloadEndedAt)), waiting: average([]), processing: average(real.map((v) => minutesBetween(v.unloadStartedAt, v.unloadEndedAt))),
    },
    {
      key: "receiving", label: "Receiving", unit: "pallets", href: "/inbound/receiving", wip: count(pallets, (p) => !p.receivedAt),
      doneToday: count(pallets, (p) => !p.parentId && isToday(p.receivedAt)), waiting: average(pallets.map((p) => (p.parentId ? null : minutesBetween(p.unloadedAt, p.receivedAt)))), processing: average([]),
    },
    {
      key: "qc", label: "Quality control", unit: "pallets", href: "/inbound/quality", wip: awaitingQc.length,
      doneToday: count(pallets, (p) => isToday(p.qcCompletedAt)), waiting: average(pallets.map((p) => minutesBetween(p.receivedAt, p.qcStartedAt))),
      processing: average(pallets.map((p) => minutesBetween(p.qcStartedAt, p.qcCompletedAt))),
    },
    {
      key: "putaway", label: "Put-away", unit: "pallets", href: "/inbound/putaway", wip: openTasks.length,
      doneToday: count(tasks, (t) => isToday(t.completedAt)), waiting: average(tasks.map((t) => minutesBetween(t.createdAt, t.acceptedAt))),
      processing: average(tasks.map((t) => minutesBetween(t.startedAt, t.completedAt))),
    },
    {
      key: "available", label: "Available", unit: "pallets", href: "/inbound/history", wip: 0,
      doneToday: availablePallets.length, waiting: average([]), processing: average([]),
    },
  ];
  const queued = stages.filter((s) => s.wip > 0 && s.key !== "scheduled");
  const bottleneck = [...queued].sort((a, b) => b.wip * ((b.waiting.value ?? 0) + (b.processing.value ?? 0) + 1) - a.wip * ((a.waiting.value ?? 0) + (a.processing.value ?? 0) + 1))[0]?.key ?? null;

  // Unloading productivity: pallets per active (unpaused) unloading hour.
  const unloaded = real.filter((v) => v.unloadStartedAt && v.unloadEndedAt);
  const hours = unloaded.reduce((s, v) => s + (minutesBetween(v.unloadStartedAt, v.unloadEndedAt)! - v.pausedMinutes) / 60, 0);
  const productivity = hours > 0 ? Math.round((unloaded.reduce((s, v) => s + unloadedPallets(v), 0) / hours) * 10) / 10 : null;

  // Staging occupancy through today, from when each pallet arrived at and left the dock area.
  const taskFor = new Map(tasks.map((t) => [t.lpnCode, t]));
  const occupancyTrend = Array.from({ length: 24 }, (_, h) => today + (h + 1) * 3_600_000)
    .filter((t) => t <= now.getTime() + 3_600_000)
    .map((t) => ({
      hour: `${String(hourOf(t - 1)).padStart(2, "0")}:00`,
      pallets: pallets.filter((p) => {
        const left = taskFor.get(p.lpnCode ?? "")?.pickedUpAt ?? (p.stagingCode ? null : p.qcCompletedAt);
        const at = Math.min(t, now.getTime());
        return p.unloadedAt.getTime() <= at && (!left || left.getTime() > at);
      }).length,
    }))
    .slice(6);

  const days = Array.from({ length: 10 }, (_, i) => today - (9 - i) * DAY_MS);
  const planned = days.map((d) => ({
    day: isoDay(d).slice(5),
    planned: appointments.filter((a) => a.startsAt.getTime() >= d && a.startsAt.getTime() < d + DAY_MS).reduce((s, a) => s + a.expectedPallets, 0),
    actual: pallets.filter((p) => !p.parentId && p.unloadedAt.getTime() >= d && p.unloadedAt.getTime() < d + DAY_MS).length,
  }));
  const receivingByHour = Array.from({ length: 24 }, (_, h) => ({ hour: `${String(h).padStart(2, "0")}:00`, pallets: count(pallets, (p) => !p.parentId && isToday(p.receivedAt) && hourOf(p.receivedAt!.getTime()) === h) })).filter((x) => x.pallets > 0);

  const tally = (values: string[]) => [...values.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<string, number>())].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

  const punctual = new Map<string, { supplier: string; onTime: number; scheduled: number }>();
  for (const a of appointments) {
    const supplier = a.inboundOrder?.supplier.name;
    const arrived = a.visits.find((v) => v.status !== "REJECTED")?.gateInAt;
    // Eligible: the vehicle has arrived, or the slot is over by more than the grace period.
    if (!supplier || (!arrived && now.getTime() - a.startsAt.getTime() < INBOUND.lateMinutes * 60_000)) continue;
    const row = punctual.get(supplier) ?? { supplier, onTime: 0, scheduled: 0 };
    row.scheduled++;
    if (arrived && minutesBetween(a.startsAt, arrived)! <= INBOUND.lateMinutes) row.onTime++;
    punctual.set(supplier, row);
  }

  return {
    all,
    pallets,
    tasks,
    exceptions,
    stages,
    bottleneck,
    expectedPallets: appointments.filter((a) => a.startsAt.getTime() >= today && a.startsAt.getTime() < today + DAY_MS).reduce((s, a) => s + a.expectedPallets, 0),
    receivedToday: count(pallets, (p) => !p.parentId && isToday(p.receivedAt)),
    awaitingQc: awaitingQc.length,
    awaitingPutaway: openTasks.length,
    passRate: passRate(pallets),
    palletDockToStock: average(pallets.map((p) => (p.visit ? minutesBetween(p.visit.dockedAt, p.availableAt) : null))),
    shipmentDockToStock: shipmentDockToStock(all),
    staging: { occupied, total: staged.length },
    putawayCycle: average(tasks.map((t) => minutesBetween(t.startedAt, t.completedAt))),
    productivity: { value: productivity, n: unloaded.length },
    qcMinutes: average(pallets.map((p) => minutesBetween(p.qcStartedAt, p.qcCompletedAt))),
    occupancyTrend,
    planned,
    receivingByHour,
    outcomes: tally(pallets.filter((p) => p.qcCompletedAt).map((p) => p.qcStatus)),
    defects: tally(pallets.filter((p) => p.defectCategory).map((p) => p.defectCategory!)),
    punctuality: [...punctual.values()],
    activeDocks: count(all, (v) => !!v.dockCode && !v.dockReleasedAt && onSite(v)),
    vehiclesWaiting: waitingQueue(all).length,
  };
}
export type InboundMeasures = Awaited<ReturnType<typeof inboundMeasures>>;

/** ASN reconciliation: expected against received, accepted, held, short and excess. */
export async function asnDetail(db: PrismaClient, asnNo: string) {
  const order = await db.inboundOrder.findUnique({
    where: { asnNo },
    include: { supplier: true, lines: { include: { sku: true, pallets: true } }, appointments: true, visits: true },
  });
  if (!order) return null;
  const finished = order.status === "COMPLETED";
  const lines = order.lines.map((l) => {
    const sum = (key: "receivedQty" | "acceptedQty" | "heldQty") => l.pallets.reduce((n, p) => n + (p[key] ?? 0), 0);
    const received = sum("receivedQty");
    const accepted = sum("acceptedQty");
    const held = sum("heldQty");
    return {
      ...l, received, accepted, held,
      pending: received - accepted - held,
      outstanding: finished ? 0 : Math.max(0, l.expectedQty - received),
      short: finished ? Math.max(0, l.expectedQty - received) : 0,
      excess: Math.max(0, received - l.expectedQty),
    };
  });
  return { order, lines };
}

export const auditFor = (db: PrismaClient, entityType: string, entityId: string) =>
  db.auditLog.findMany({ where: { entityType, entityId }, include: { user: true }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
