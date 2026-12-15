/** Figures for one person, for profiles and the performance table. Nobody is scored or ranked. */
import { CATEGORIES, mean, performanceEfficiency, productivity, STAGES, type Category, type Employee, type Facts } from "../../domain/analytics/core";
import { buckets, filterActivities, timeFor, type Filter } from "../../domain/analytics/metrics";

export function personSummary(facts: Facts, f: Filter, employee: Employee) {
  const activities = filterActivities(facts, { ...f, user: employee.code });
  const work = activities.filter((a) => a.category === "direct");
  const done = work.filter((a) => a.outcome === "Done" && a.end !== null);
  const exceptions = work.filter((a) => a.outcome === "Exception").length;
  const waits = done.flatMap((a) => (a.queuedAt !== undefined && a.queuedAt <= a.start ? [(a.start - a.queuedAt) / 60_000] : []));
  const time = timeFor(facts, { ...f, user: employee.code });
  const efficiency = performanceEfficiency(activities);
  const outputs = productivity(activities);
  const primary = outputs.find((o) => o.stage === employee.primary) ?? outputs.sort((a, b) => b.hours - a.hours)[0];
  return {
    employee, activities, time, outputs,
    tasks: done.length,
    exceptions,
    clean: done.length + exceptions ? (done.length / (done.length + exceptions)) * 100 : null,
    processingMin: mean(done.map((a) => (a.end! - a.start) / 60_000)),
    waitingMin: mean(waits),
    utilisation: time.operational,
    efficiency,
    rate: primary && primary.perHour !== null ? { value: primary.perHour, unit: `${primary.unit} per labour hour`, stage: STAGES[primary.stage], samples: primary.samples } : null,
    trainingHours: time.total.training / 3_600_000,
    outsideControlHours: (time.total["wait-inventory"] + time.total["wait-equipment"] + time.total.downtime) / 3_600_000,
  };
}

/** The same figures per day, week or month, for trend charts. */
export function personTrend(facts: Facts, f: Filter, employee: Employee) {
  return buckets(f).map((b) => {
    const s = personSummary(facts, { ...f, ...b }, employee);
    const round = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
    return { label: b.label, tasks: s.tasks, utilisation: round(s.utilisation), efficiency: round(s.efficiency.value), waiting: round(s.waitingMin) };
  });
}

export const hoursRow = (label: string, t: Record<Category, number>) => ({ label, ...Object.fromEntries((Object.keys(CATEGORIES) as Category[]).map((c) => [c, Math.round((t[c] / 3_600_000) * 10) / 10])) });
export const CATEGORY_SERIES = (Object.keys(CATEGORIES) as Category[]).map((c) => ({
  key: c, label: CATEGORIES[c],
  colour: ({ direct: "#2563eb", travel: "#0d9488", support: "#4d7c0f", downtime: "#be185d", "wait-equipment": "#b45309", "wait-inventory": "#d97706", training: "#7c3aed", break: "#94a3b8", unclassified: "#cbd5e1" } as Record<Category, string>)[c],
}));
