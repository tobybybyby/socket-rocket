/**
 * Every KPI is calculated here and only here. Screens, the digital twin, the Control Tower and the
 * exports call these functions, so a figure cannot differ between them.
 */
import { dayStart, DAY_MS, hourOf, isoDay } from "../period";
import { CARTON_FLOW_ALLOCATED, CARTON_FLOW_LANES, INBOUND_STAGING, OUTBOUND_STAGING, RESERVE_POSITIONS } from "./capacity";
import {
  CATEGORIES, DEPARTMENTS, departmentOf, HOUR, mean, percentile, performanceEfficiency, productivity, STAGES, STANDARDS, timeByCategory, utilisation,
  type Activity, type Category, type Facts, type Stage,
} from "./core";

export interface Filter {
  start: number;
  end: number;
  department?: string;
  stage?: string;
  zoneStages?: Stage[];
  user?: string;
}

const inWindow = (t: number | undefined | null, f: { start: number; end: number }) => t !== undefined && t !== null && t >= f.start && t < f.end;

export function filterActivities(facts: Facts, f: Filter): Activity[] {
  return facts.activities.filter(
    (a) => a.start >= f.start && a.start < f.end && (!f.user || a.user === f.user) && (!f.stage || a.stage === f.stage) && (!f.department || departmentOf(a.stage) === f.department) && (!f.zoneStages || f.zoneStages.includes(a.stage)),
  );
}

/** Time per category for one or all people: each person's time is reconciled separately, then added. */
export function timeFor(facts: Facts, f: Filter) {
  const total = Object.fromEntries((Object.keys(CATEGORIES) as Category[]).map((c) => [c, 0])) as Record<Category, number>;
  const byUser = new Map<string, Record<Category, number>>();
  const activities = new Map<string, Activity[]>();
  for (const a of filterActivities(facts, { start: f.start - DAY_MS, end: f.end, user: f.user })) (activities.get(a.user) ?? activities.set(a.user, []).get(a.user)!).push(a);
  const shifts = new Map<string, { start: number; end: number }[]>();
  for (const s of facts.shifts) {
    if ((f.user && s.user !== f.user) || s.end <= f.start || s.start >= f.end) continue;
    (shifts.get(s.user) ?? shifts.set(s.user, []).get(s.user)!).push({ start: Math.max(s.start, f.start), end: Math.min(s.end, f.end, facts.now) });
  }
  for (const [user, windows] of shifts) {
    const t = timeByCategory(windows, (activities.get(user) ?? []).map((a) => ({ start: a.start, end: a.end ?? facts.now, category: a.category })));
    byUser.set(user, t);
    for (const c of Object.keys(total) as Category[]) total[c] += t[c];
  }
  return { total, byUser, ...utilisation(total) };
}

export interface Value { value: number | null; sample: number; unit: string; note?: string }

const value = (v: number | null, sample: number, unit: string, note?: string): Value => ({ value: v === null || !Number.isFinite(v) ? null : v, sample, unit, note });
const share = (n: number, d: number, sample = d, note?: string) => value(d ? (n / d) * 100 : null, sample, "%", note);

/** Orders whose due time falls in the period and has passed: open overdue ones stay in the sample. */
export const dueOrders = (facts: Facts, f: Filter) => facts.orders.filter((o) => inWindow(o.dueAt, f) && o.dueAt <= facts.now);
/** Delivered within two hours of the due time (assumed window) and complete. */
export const onTimeInFull = (o: Facts["orders"][number]) => Boolean(o.inFull && o.deliveredAt && o.deliveredAt <= o.dueAt + 2 * HOUR);

export function kpiValues(facts: Facts, f: Filter) {
  const due = dueOrders(facts, f);
  const settled = due.filter((o) => o.dueAt + 2 * HOUR <= facts.now || o.deliveredAt);
  const counts = facts.quality.filter((q) => q.kind === "count" && inWindow(q.at, f));
  const counted = counts.reduce((n, q) => n + q.quantity, 0);
  const days = facts.days.filter((d) => inWindow(d.at, f) && d.reserveAvg !== null);
  const activities = filterActivities(facts, f);
  const eff = performanceEfficiency(activities);
  const time = timeFor(facts, f);
  const shipped = facts.orders.filter((o) => inWindow(o.dispatchedAt, f));
  const cycle = shipped.map((o) => (o.dispatchedAt! - o.orderedAt) / HOUR);
  const down = facts.downtime.filter((d) => d.category === "FAILURE" && d.start >= f.start && d.start < f.end);
  const downHours = down.reduce((n, d) => n + ((d.end ?? facts.now) - d.start) / HOUR, 0);
  const scheduledEquipment = facts.equipment.filter((e) => !e.spare).length * facts.days.filter((d) => inWindow(d.at, f)).length * 10;
  return {
    fill: share(due.filter((o) => o.dispatchedAt && o.inFull).length, due.length),
    otif: share(settled.filter(onTimeInFull).length, settled.length),
    accuracy: share(counted - counts.reduce((n, q) => n + q.bad, 0), counted, counted, "Counted locations without a variance"),
    reserve: value(days.length ? (mean(days.map((d) => d.reserveAvg!))! / RESERVE_POSITIONS) * 100 : null, days.length, "%", "Average of daily occupancy"),
    productivity: value(eff.value, eff.samples, "%", "Standard hours earned ÷ actual hours on work that has a standard"),
    utilisation: value(time.operational, time.byUser.size, "%", `${time.coverage === null ? "No" : Math.round(time.coverage) + "%"} of scheduled time is classified`),
    cycle: value(mean(cycle), cycle.length, "h"),
    throughput: value(shipped.length ? shipped.length : null, shipped.length, "orders"),
    availability: share(Math.max(0, scheduledEquipment - downHours), scheduledEquipment, down.length, "Production equipment, 10 operating hours a day"),
  };
}
export type KpiKey = keyof ReturnType<typeof kpiValues>;

/** Percentage points for percentages, percent change otherwise. */
export function change(current: Value, previous: Value) {
  if (current.value === null || previous.value === null) return null;
  if (current.unit === "%") return { amount: current.value - previous.value, unit: "pts" as const };
  if (!previous.value) return null;
  return { amount: ((current.value - previous.value) / previous.value) * 100, unit: "%" as const };
}

// ───────────── Series ─────────────

/** Days for periods up to five weeks, then weeks, then months. */
export function buckets(f: { start: number; end: number }) {
  const days = Math.ceil((f.end - dayStart(f.start)) / DAY_MS);
  const size = days <= 35 ? 1 : days <= 182 ? 7 : 30;
  const out: { label: string; start: number; end: number }[] = [];
  for (let t = dayStart(f.start); t < f.end; t += size * DAY_MS) out.push({ label: isoDay(t).slice(5), start: Math.max(t, f.start), end: Math.min(t + size * DAY_MS, f.end) });
  return out;
}

export function series(facts: Facts, f: Filter) {
  return buckets(f).map((b) => {
    const window = { ...f, ...b };
    const due = dueOrders(facts, window);
    const k = kpiValues(facts, window);
    const days = facts.days.filter((d) => inWindow(d.at, b));
    const round = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
    return {
      label: b.label,
      inbound: days.reduce((n, d) => n + d.inboundPallets, 0),
      outbound: days.reduce((n, d) => n + d.outboundPallets, 0),
      planned: due.length,
      completed: due.filter((o) => o.dispatchedAt).length,
      utilisation: round(k.utilisation.value), productivity: round(k.productivity.value), reserve: round(k.reserve.value),
      otif: round(k.otif.value), availability: round(k.availability.value), fillRate: round(k.fill.value), accuracy: round(k.accuracy.value), cycle: round(k.cycle.value),
      returns: facts.quality.filter((q) => q.kind === "return" && inWindow(q.at, b)).reduce((n, q) => n + q.quantity, 0),
      defects: facts.quality.filter((q) => q.kind === "defect" && inWindow(q.at, b)).reduce((n, q) => n + q.quantity, 0),
      exceptions: facts.quality.filter((q) => (q.kind === "defect" || q.kind === "shortage") && inWindow(q.at, b)).length + facts.downtime.filter((d) => d.category === "FAILURE" && inWindow(d.start, b)).length,
    };
  });
}

/** Output per labour hour of each department's stages, in the stage's own unit. */
export function departmentProductivity(facts: Facts, f: Filter) {
  return productivity(filterActivities(facts, f)).map((p) => ({ ...p, label: STAGES[p.stage], department: departmentOf(p.stage) }));
}

// ───────────── Material flow ─────────────

export function processStages(facts: Facts, f: Filter) {
  const all = filterActivities(facts, f);
  return (Object.keys(STAGES) as Stage[]).flatMap((stage) => {
    const mine = all.filter((a) => a.stage === stage);
    const done = mine.filter((a) => a.category === "direct" && a.outcome === "Done" && a.end !== null);
    const open = mine.filter((a) => a.outcome === "Open");
    const queue = f.user ? 0 : (facts.queued?.[stage] ?? 0);
    if (!done.length && !open.length && !queue) return [];
    const processing = done.map((a) => (a.end! - a.start) / 60_000);
    const waiting = done.flatMap((a) => (a.queuedAt !== undefined && a.queuedAt <= a.start ? [(a.start - a.queuedAt) / 60_000] : []));
    const cycle = done.flatMap((a) => (a.queuedAt !== undefined ? [(a.end! - a.queuedAt) / 60_000] : []));
    const travel = mine.filter((a) => a.category === "travel" && a.end !== null).map((a) => (a.end! - a.start) / 60_000);
    const blocked = mine.filter((a) => (a.category.startsWith("wait") || a.category === "downtime") && a.end !== null).reduce((n, a) => n + (a.end! - a.start) / 60_000, 0);
    const quantity = done.reduce((n, a) => n + a.quantity, 0);
    const busyHours = processing.reduce((a, b) => a + b, 0) / 60;
    const operatingDays = new Set(done.map((a) => a.day)).size;
    const elapsed = operatingDays * 9;
    const s = STANDARDS[stage];
    const rate = busyHours ? quantity / busyHours : null;
    return [{
      stage, label: STAGES[stage], unit: done.find((a) => a.unit)?.unit ?? "", tasks: done.length, quantity, wip: open.length,
      queue,
      avg: mean(processing), median: percentile(processing, 50), p90: percentile(processing, 90), p95: percentile(processing, 95),
      wait: mean(waiting), travel: mean(travel), cycle: mean(cycle), blocked,
      throughput: elapsed ? quantity / elapsed : null,
      benchmark: s && rate ? (rate / (60 / s.minutesPerUnit) - 1) * 100 : null,
    }];
  });
}

/** Longest waits before work started, for the investigation table. */
export function longestWaits(facts: Facts, f: Filter, limit = 15) {
  return filterActivities(facts, f)
    .filter((a) => a.queuedAt !== undefined && a.start >= a.queuedAt)
    .sort((a, b) => b.start - b.queuedAt! - (a.start - a.queuedAt!))
    .slice(0, limit)
    .map((a) => ({ id: a.id, ref: a.ref, day: a.day, stage: STAGES[a.stage], user: a.user, waitedMin: Math.round((a.start - a.queuedAt!) / 60_000), outcome: a.outcome }));
}

/** Hour of day × department: minutes of the chosen categories. */
export function hourlyHeat(facts: Facts, f: Filter, categories: Category[]) {
  const rows = Object.keys(DEPARTMENTS).map((d) => ({ label: d, cells: new Array<number>(12).fill(0) }));
  for (const a of filterActivities(facts, f)) {
    if (!categories.includes(a.category) || a.end === null) continue;
    const row = rows.find((r) => r.label === departmentOf(a.stage))!;
    for (let t = a.start; t < a.end; ) {
      const next = Math.min(a.end, (Math.floor(t / HOUR) + 1) * HOUR);
      const i = hourOf(t) - 6;
      if (i >= 0 && i < 12) row.cells[i] += (next - t) / 60_000;
      t = next;
    }
  }
  return { columns: Array.from({ length: 12 }, (_, i) => `${String(i + 6).padStart(2, "0")}h`), rows };
}

export function delayReasons(facts: Facts, f: Filter) {
  const by = new Map<string, number>();
  for (const a of filterActivities(facts, f)) if (a.reason && a.end !== null) by.set(a.reason, (by.get(a.reason) ?? 0) + (a.end - a.start) / HOUR);
  const rows = [...by].map(([reason, hours]) => ({ reason, hours: Math.round(hours * 10) / 10 })).sort((a, b) => b.hours - a.hours);
  const total = rows.reduce((n, r) => n + r.hours, 0);
  let run = 0;
  return rows.map((r) => ({ ...r, cumulative: total ? Math.round(((run += r.hours) / total) * 100) : 0 }));
}

// ───────────── Capacity ─────────────

export function capacityHistory(facts: Facts, f: Filter) {
  const days = facts.days.filter((d) => inWindow(d.at, f));
  const row = (key: keyof Facts["days"][number], label: string, capacity: number, unit: string) => {
    const values = days.map((d) => d[key]).filter((v): v is number => typeof v === "number");
    const avg = mean(values);
    return { label, capacity, unit, average: avg, peak: values.length ? Math.max(...values) : null, latest: values.at(-1) ?? null, above85: values.filter((v) => v / capacity > 0.85).length, days: values.length };
  };
  return [
    row("reserveAvg", "Reserve pallet positions", RESERVE_POSITIONS, "positions"),
    row("inboundStagingPeak", "Inbound staging, daily peak", INBOUND_STAGING, "positions"),
    row("outboundStagingPeak", "Outbound staging, daily peak", OUTBOUND_STAGING, "positions"),
    row("rtvM2", "Vendor-return area, estimated", 90, "m²"),
  ];
}
export const CARTON_FLOW = { lanes: CARTON_FLOW_LANES, allocated: CARTON_FLOW_ALLOCATED, pct: (CARTON_FLOW_ALLOCATED / CARTON_FLOW_LANES) * 100 };

// ───────────── Equipment ─────────────

export function equipmentStats(facts: Facts, f: Filter) {
  const days = facts.days.filter((d) => inWindow(d.at, f)).length;
  return facts.equipment.map((e) => {
    const down = facts.downtime.filter((d) => d.equipment === e.code && d.start >= f.start && d.start < f.end);
    const hours = (c: string) => down.filter((d) => d.category === c).reduce((n, d) => n + ((d.end ?? facts.now) - d.start) / HOUR, 0);
    const failures = down.filter((d) => d.category === "FAILURE");
    const repaired = failures.filter((d) => d.end !== null);
    const scheduled = days * 10;
    const unplanned = hours("FAILURE");
    const active = facts.activities.filter((a) => a.equipment === e.code && a.end !== null && a.start >= f.start && a.start < f.end && (a.category === "direct" || a.category === "travel")).reduce((n, a) => n + (a.end! - a.start) / HOUR, 0);
    const available = Math.max(0, scheduled - unplanned);
    return {
      code: e.code, type: e.type, spare: e.spare, scheduled, available, active, idle: Math.max(0, available - active), charging: hours("CHARGING"), planned: hours("PLANNED"), unplanned,
      failures: failures.length, mtbf: failures.length ? (scheduled - unplanned) / failures.length : null, mttr: repaired.length ? hours("FAILURE") / repaired.length : null,
      availability: scheduled ? (available / scheduled) * 100 : null, utilisation: available && /truck/i.test(e.type) ? (active / available) * 100 : null,
      tasks: failures.reduce((n, d) => n + d.tasks, 0), orders: failures.reduce((n, d) => n + d.orders, 0),
    };
  });
}
