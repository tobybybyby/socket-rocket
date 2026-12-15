/** The live workforce board and the day plan. Positions are last confirmed records, never tracking. */
import { STAGE_ZONE, STAGES, timeByCategory, HOUR, type Employee, type Facts, type Stage } from "../../domain/analytics/core";
import { dayStart, isoDay } from "../../domain/period";
import { SCHEDULE } from "../../domain/control";
import type { PrismaClient } from "../../generated/prisma/client";

export const STATUSES = ["Scheduled", "Available", "Assigned", "Working", "Travelling", "Waiting", "Blocked", "On Break", "Offline", "Shift Completed"] as const;
export type Status = (typeof STATUSES)[number];
export const SHIFT = { startMin: 7 * 60, endMin: 16 * 60 };

export interface Member {
  code: string;
  name: string;
  role: string;
  qualified: string[];
  shift: string;
  zone: string;
  task: string | null;
  taskType: string | null;
  reference: string | null;
  equipment: string | null;
  since: number | null;
  done: number;
  remaining: number;
  overdue: number;
  status: Status;
  updated: number | null;
  rostered: boolean;
}

const OPEN_TASKS = ["OPEN", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "AWAITING_CONFIRMATION", "TRAVELLING", "EXCEPTION"] as const;
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export async function liveBoard(db: PrismaClient, facts: Facts, now: Date) {
  const t = now.getTime();
  const today = dayStart(t);
  const minutes = (t - today) / 60_000;
  const [users, tasks, picks, equipment, plan] = await Promise.all([
    db.user.findMany(),
    db.task.findMany({ where: { OR: [{ status: { in: [...OPEN_TASKS] } }, { completedAt: { gte: new Date(today) } }] }, orderBy: { id: "asc" } }),
    db.allocation.findMany({ where: { OR: [{ status: "OPEN", assigneeId: { not: null } }, { completedAt: { gte: new Date(today) } }] }, include: { sku: true, location: true, line: { include: { outboundOrder: true } } }, orderBy: { id: "asc" } }),
    db.equipment.findMany(),
    dayPlan(db, facts.employees, isoDay(t)),
  ]);
  const byCode = new Map(users.map((u) => [u.code, u]));
  const members: Member[] = facts.employees.filter((e) => e.active).map((e) => {
    const u = byCode.get(e.code)!;
    const mine = tasks.filter((x) => x.assigneeId === u.id && x.status !== "CANCELLED");
    const open = mine.filter((x) => x.status !== "DONE" && !x.completedAt);
    const myPicks = picks.filter((p) => p.assigneeId === u.id);
    const openPicks = myPicks.filter((p) => p.status === "OPEN" && p.line?.outboundOrder.releasedAt);
    const task = open.find((x) => x.startedAt) ?? open[0];
    const pick = openPicks.find((p) => p.startedAt) ?? openPicks[0];
    const planned = plan.blocks.filter((b) => b.user === e.code);
    const block = planned.find((b) => minutes >= b.startMin && minutes < b.endMin);
    const start = Math.min(SHIFT.startMin, ...planned.map((b) => b.startMin));
    const end = Math.max(SHIFT.endMin, ...planned.map((b) => b.endMin));
    let status: Status;
    if (!e.rostered && !task && !pick) status = "Offline";
    else if (u.onBreak) status = "On Break";
    else if (task?.status === "EXCEPTION" || task?.exceptionNote) status = "Blocked";
    else if (task?.pausedAt || pick?.paused) status = "Waiting";
    else if (task?.status === "TRAVELLING") status = "Travelling";
    else if (task?.startedAt || pick?.startedAt) status = "Working";
    else if (task || pick) status = "Assigned";
    else if (minutes < start) status = "Scheduled";
    else if (minutes >= end) status = "Shift Completed";
    else status = block?.stage === "break" ? "On Break" : "Available";
    const stage: Stage | null = task ? (task.type === "REPLENISHMENT" ? "replenishment" : task.type === "PUTAWAY" ? "putaway" : "support") : pick ? (pick.method === "COIL" ? "pick-wire" : pick.method === "CARTON" ? "pick-carton" : "pick-flow") : null;
    const last = [...mine.map((x) => x.completedAt ?? x.startedAt ?? x.createdAt), ...myPicks.map((p) => p.completedAt ?? p.startedAt)].filter(Boolean).map((d) => d!.getTime());
    return {
      code: e.code, name: e.name, role: e.role, qualified: [e.primary, ...e.secondary].map((s) => STAGES[s]), shift: `${hhmm(start)}–${hhmm(end)}`,
      zone: stage ? STAGE_ZONE[stage] : block && block.stage !== "break" ? STAGE_ZONE[block.stage as Stage] : e.zone,
      task: task ? `${task.type === "REPLENISHMENT" ? "Refill" : "Put-away"} ${task.fromCode ?? ""} → ${task.toCode ?? ""}` : pick ? `Pick PT-${pick.id} at ${pick.location.code}` : null,
      taskType: stage ? STAGES[stage] : null,
      reference: task?.skuCode ?? (pick ? `${pick.sku.code}${pick.line ? ` · ${pick.line.outboundOrder.orderNo}` : ""}` : null),
      equipment: task?.equipmentCode ?? equipment.find((q) => q.assignedUserId === u.id)?.code ?? null,
      since: task?.startedAt?.getTime() ?? pick?.startedAt?.getTime() ?? null,
      done: mine.filter((x) => x.completedAt && x.completedAt.getTime() >= today).length + myPicks.filter((p) => p.status === "PICKED").length,
      remaining: open.length + openPicks.length,
      overdue: open.filter((x) => x.createdAt.getTime() < t - 4 * HOUR).length + openPicks.filter((p) => p.line && p.line.outboundOrder.dueAt < now).length,
      status, updated: last.length ? Math.max(...last) : null, rostered: e.rostered,
    };
  });
  const scheduled = members.filter((m) => m.rostered);
  const count = (s: Status) => members.filter((m) => m.status === s).length;
  const onShift = minutes >= SHIFT.startMin && minutes < SHIFT.endMin;
  const todayFacts = facts.activities.filter((a) => a.day === isoDay(t));
  let direct = 0;
  let net = 0;
  for (const m of scheduled) {
    const c = timeByCategory([{ start: today + SHIFT.startMin * 60_000, end: Math.min(t, today + SHIFT.endMin * 60_000) }], todayFacts.filter((a) => a.user === m.code).map((a) => ({ start: a.start, end: a.end ?? t, category: a.category })));
    direct += c.direct + c.travel + c.support;
    net += Object.values(c).reduce((x, y) => x + y, 0) - c.break - c.training;
  }
  return {
    members, onShift,
    kpis: {
      accounts: users.length, scheduled: scheduled.length, support: members.filter((m) => !m.rostered).length,
      active: members.filter((m) => ["Working", "Travelling", "Assigned", "Waiting", "Blocked"].includes(m.status)).length,
      available: count("Available"), working: count("Working"), waiting: count("Waiting"), blocked: count("Blocked"), onBreak: count("On Break"),
      utilisation: net > 0 ? (direct / net) * 100 : null,
      outstanding: members.reduce((n, m) => n + m.remaining, 0) + tasks.filter((x) => !x.assigneeId && !x.completedAt && x.status !== "CANCELLED").length,
      overdue: members.reduce((n, m) => n + m.overdue, 0),
    },
    unassigned: tasks.filter((x) => !x.assigneeId && !x.completedAt && x.status !== "CANCELLED"),
  };
}

export interface Block { id: number | null; user: string; stage: Stage | "break"; startMin: number; endMin: number; equipment: string | null }

/** The standard day of each rostered person, following the accepted wave schedule. */
export function standardPlan(people: Employee[]): Block[] {
  const at = (h: number) => Math.round(h * 60);
  const out: Block[] = [];
  const counters: Record<string, number> = {};
  for (const e of people.filter((p) => p.rostered)) {
    const i = (counters[e.role] = (counters[e.role] ?? 0) + 1) - 1;
    const add = (stage: Block["stage"], from: number, to: number, equipment: string | null = null) => out.push({ id: null, user: e.code, stage, startMin: at(from), endMin: at(to), equipment });
    const lunch = 13 + (i % 2) * 0.25;
    if (e.role === "PICKER") {
      const stage: Stage = i % 10 < 2 ? "pick-carton" : i % 10 < 7 ? "pick-flow" : "pick-wire";
      add(stage, SCHEDULE.wave1.pickStart, SCHEDULE.wave1.pickEnd);
      add(stage, SCHEDULE.wave2.pickStart, SCHEDULE.wave2.pickEnd);
      add("break", lunch, lunch + 0.75);
      add(i % 3 === 0 ? "replenishment" : i % 3 === 1 && e.secondary.includes("putaway") ? "putaway" : "count", 14, 16);
    } else if (e.role === "PACKING_VAS_OPERATOR") {
      add("packing", 7.5, 11 + i * 0.25);
      add("break", 11 + i * 0.25, 11.75 + i * 0.25);
      add("packing", 11.75 + i * 0.25, 14);
      add("kitting", 14, 16);
    } else if (e.role === "DISPATCH_OFFICER") {
      add("staging", 7.5, 9);
      add("loading", SCHEDULE.wave1.loadStart, SCHEDULE.wave1.departBy, `PJ-${(i % 2) + 1}`);
      add("break", 12, 12.75);
      add("loading", SCHEDULE.wave2.loadStart, SCHEDULE.wave2.departBy, `PJ-${(i % 2) + 1}`);
    } else {
      const truck = `RT-${(i % 2) + 1}`;
      add("replenishment", 7, 9, truck);
      add("unloading", 9, 11.5);
      add("break", 11.5, 12.25);
      add("putaway", 12.25, 14, truck);
      add("replenishment", SCHEDULE.mainRefill - 2, 16, truck);
    }
  }
  return out;
}

export async function dayPlan(db: PrismaClient, people: Employee[], day: string) {
  const rows = await db.scheduleAssignment.findMany({ where: { day }, orderBy: [{ userCode: "asc" }, { startMin: "asc" }] });
  const blocks: Block[] = rows.length
    ? rows.map((r) => ({ id: r.id, user: r.userCode, stage: r.stage as Block["stage"], startMin: r.startMin, endMin: r.endMin, equipment: r.equipmentCode }))
    : standardPlan(people);
  return { blocks, edited: rows.length > 0 };
}

export interface Conflict { user: string; kind: string; detail: string }

/** Every rule a plan is checked against, both on screen and before a change is saved. */
export function planConflicts(blocks: Block[], people: Employee[], required: { pickers: number[] }): Conflict[] {
  const out: Conflict[] = [];
  const person = new Map(people.map((p) => [p.code, p]));
  const overlap = (a: Block, b: Block) => a.startMin < b.endMin && b.startMin < a.endMin;
  blocks.forEach((b, i) => {
    const e = person.get(b.user);
    const name = `${b.stage === "break" ? "Break" : STAGES[b.stage]} ${hhmm(b.startMin)}–${hhmm(b.endMin)}`;
    if (!e) return out.push({ user: b.user, kind: "Availability", detail: `${name}: not an active direct employee.` });
    if (!e.rostered) out.push({ user: b.user, kind: "Availability", detail: `${name}: not in the rostered headcount.` });
    if (b.stage !== "break" && b.stage !== e.primary && !e.secondary.includes(b.stage)) out.push({ user: b.user, kind: "Qualification", detail: `${name}: not qualified.` });
    if (b.startMin < SHIFT.startMin || b.endMin > SHIFT.endMin) out.push({ user: b.user, kind: "Overtime", detail: `${name}: outside ${hhmm(SHIFT.startMin)}–${hhmm(SHIFT.endMin)}.` });
    for (const other of blocks.slice(i + 1)) {
      if (!overlap(b, other)) continue;
      if (other.user === b.user) out.push({ user: b.user, kind: "Overlap", detail: `${name} overlaps another assignment.` });
      else if (b.equipment && other.equipment === b.equipment) out.push({ user: b.user, kind: "Equipment", detail: `${b.equipment} is planned for ${b.user} and ${other.user} at once.` });
    }
  });
  for (const code of new Set(blocks.map((b) => b.user))) {
    const worked = blocks.filter((b) => b.user === code && b.stage !== "break").reduce((n, b) => n + b.endMin - b.startMin, 0);
    if (worked > 8.5 * 60) out.push({ user: code, kind: "Workload", detail: `${(worked / 60).toFixed(1)} h planned, above 8.5 h.` });
    if (!blocks.some((b) => b.user === code && b.stage === "break")) out.push({ user: code, kind: "Break", detail: "No break planned." });
  }
  [[SCHEDULE.wave1, required.pickers[0]], [SCHEDULE.wave2, required.pickers[1]]].forEach(([w, need], i) => {
    const wave = w as { pickStart: number; pickEnd: number };
    const have = new Set(blocks.filter((b) => b.stage.startsWith("pick") && b.startMin < wave.pickEnd * 60 && b.endMin > wave.pickStart * 60).map((b) => b.user)).size;
    if (have < (need as number)) out.push({ user: "–", kind: "Understaffed", detail: `Wave ${i + 1}: ${have} pickers planned, ${need} needed.` });
  });
  return out;
}
export { hhmm };
