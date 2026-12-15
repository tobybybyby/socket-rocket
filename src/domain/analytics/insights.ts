/**
 * Bottlenecks and recommendations from transparent rules. Each carries its evidence and says
 * whether a cause is recorded (confirmed) or only coincides (possible). Nothing is acted on.
 */
import { HOUR, STAGE_ZONE, STAGES, type Facts, type Stage } from "./core";
import { equipmentStats, filterActivities, processStages, type Filter } from "./metrics";
import { RESERVE_POSITIONS } from "./capacity";

export const THRESHOLDS = { waitMinutes: 45, blockedShare: 0.04, occupancy: 0.85, rtv: 0.7, downtimeHours: 2, benchmarkShortfall: -10 };

export interface Bottleneck {
  stage: Stage;
  label: string;
  zone: string;
  score: number;
  workload: number;
  unit: string;
  capacityPerHour: number | null;
  wip: number;
  queueGrowth: number;
  waitMin: number | null;
  blockedHours: number;
  affectedOrders: number;
  confirmed: string[];
  possible: string[];
  action: string;
}

/** score = 40·waiting + 35·blocked time + 25·open work, each capped at its threshold. */
export function bottlenecks(facts: Facts, f: Filter): Bottleneck[] {
  const span = f.end - f.start;
  const earlier = processStages(facts, { ...f, start: f.start - span, end: f.start });
  const activities = filterActivities(facts, f);
  return processStages(facts, f)
    .map((s) => {
      const mine = activities.filter((a) => a.stage === s.stage);
      const total = mine.reduce((n, a) => n + ((a.end ?? facts.now) - a.start), 0);
      const blockedShare = total ? (s.blocked * 60_000) / total : 0;
      const reasons = [...new Set(mine.flatMap((a) => (a.reason ? [a.reason] : [])))];
      const possible: string[] = [];
      if (s.benchmark !== null && s.benchmark < THRESHOLDS.benchmarkShortfall) possible.push(`Output is ${Math.round(-s.benchmark)}% under the planning rate; the cause is not recorded.`);
      if ((s.wait ?? 0) > THRESHOLDS.waitMinutes) possible.push("Work waits before it starts; staffing or an earlier stage may be the reason.");
      const down = facts.downtime.filter((d) => d.category === "FAILURE" && d.start >= f.start && d.start < f.end);
      const affected = s.stage.startsWith("pick") || s.stage === "packing" || s.stage === "loading" ? down.reduce((n, d) => n + d.orders, 0) : 0;
      const score = Math.round(40 * Math.min(1, (s.wait ?? 0) / THRESHOLDS.waitMinutes) + 35 * Math.min(1, blockedShare / THRESHOLDS.blockedShare) + 25 * Math.min(1, (s.wip + s.queue) / 10));
      return {
        stage: s.stage, label: s.label, zone: STAGE_ZONE[s.stage], score, workload: s.quantity, unit: s.unit, capacityPerHour: s.throughput, wip: s.wip + s.queue,
        queueGrowth: s.wip - (earlier.find((e) => e.stage === s.stage)?.wip ?? 0), waitMin: s.wait, blockedHours: s.blocked / 60, affectedOrders: affected, confirmed: reasons, possible,
        action: reasons.some((r) => /replenish|empty/i.test(r)) ? "Release replenishment for the pick faces before the wave." : reasons.some((r) => /conveyor|fail/i.test(r)) ? "Check the equipment record and agree the fallback." : (s.wait ?? 0) > THRESHOLDS.waitMinutes ? "Move a qualified person to this stage or release work later." : "Keep watching; no action indicated.",
      };
    })
    .filter((b) => b.score > 0)
    .sort((a, b) => b.score - a.score);
}

export const PRIORITIES = ["Critical", "High", "Medium", "Low"] as const;
export interface Recommendation {
  key: string;
  priority: (typeof PRIORITIES)[number];
  issue: string;
  stage: string;
  zone: string;
  evidence: string[];
  impact: string;
  action: string;
  improvement: string | null;
  resources: string;
  dataQuality: string;
  assumptions: string;
  href: string;
  scenario?: string;
}

export interface Extra {
  /** Open replenishment tasks and short pick faces in the application records. */
  openReplenishment: number;
  openExceptions: number;
}

export function recommendations(facts: Facts, f: Filter, extra: Extra): Recommendation[] {
  const out: Recommendation[] = [];
  const quality = facts.source === "history" ? "Synthetic history: illustrative only" : "Application records (seeded demonstration data)";
  const add = (r: Omit<Recommendation, "dataQuality" | "key"> & { key: string }) => out.push({ ...r, dataQuality: quality, key: `${facts.source}:${r.key}` });
  const top = bottlenecks(facts, f);
  for (const b of top.slice(0, 3)) {
    if (b.score < 40) continue;
    add({
      key: `bottleneck-${b.stage}`, priority: b.score >= 75 ? "High" : "Medium", issue: `${b.label} is a constraint`, stage: b.label, zone: b.zone,
      evidence: [`Average wait ${b.waitMin === null ? "not recorded" : Math.round(b.waitMin) + " min"}`, `${b.blockedHours.toFixed(1)} h blocked`, `${b.wip} tasks open`, ...b.confirmed.map((c) => `Recorded reason: ${c}`)],
      impact: b.affectedOrders ? `${b.affectedOrders} orders were exposed to equipment failures.` : "Later stages may start late.", action: b.action, improvement: b.blockedHours ? `Up to ${b.blockedHours.toFixed(1)} h of blocked time, if the recorded causes are removed.` : null,
      resources: "Supervisor review", assumptions: "Score weights: 40 waiting, 35 blocked time, 25 open work.", href: `/performance/flow?stage=${b.stage}`, scenario: "E",
    });
  }
  const days = facts.days.filter((d) => d.at >= f.start && d.at < f.end);
  const peak = Math.max(0, ...days.map((d) => d.reservePeak ?? 0));
  if (peak / RESERVE_POSITIONS > THRESHOLDS.occupancy)
    add({ key: "reserve", priority: "High", issue: "Reserve storage is close to capacity", stage: "Storage", zone: "RESERVE", evidence: [`Peak ${peak} of ${RESERVE_POSITIONS} positions`], impact: "Put-away choices narrow and travel grows.", action: "Review slow-moving stock and the next expansion phase.", improvement: null, resources: "Manager decision; phase 2 is not built", assumptions: "85% warning level.", href: "/performance/capacity", scenario: "G2" });
  const rtv = Math.max(0, ...days.map((d) => d.rtvM2 ?? 0));
  if (rtv / 90 > THRESHOLDS.rtv)
    add({ key: "rtv", priority: "Medium", issue: "Vendor-return area fills before collection", stage: "Returns and quarantine", zone: "WING", evidence: [`Peak ${rtv} m² of 90 m², estimated from pallet footprints`], impact: "Held goods may spill into other cells.", action: "Review the 30-day collection frequency with vendors.", improvement: null, resources: "Purchasing", assumptions: "Footprint is estimated, not measured.", href: "/returns/rtv" });
  for (const e of equipmentStats(facts, f)) {
    if (e.spare || e.unplanned < THRESHOLDS.downtimeHours) continue;
    add({ key: `equipment-${e.code}`, priority: e.unplanned > 8 ? "High" : "Medium", issue: `${e.code} lost ${e.unplanned.toFixed(1)} h to failures`, stage: e.type, zone: e.type === "Conveyor" ? "PICK" : "RESERVE", evidence: [`${e.failures} failures`, `Mean repair ${e.mttr === null ? "not available" : e.mttr.toFixed(1) + " h"}`], impact: `${e.tasks} tasks and ${e.orders} orders affected.`, action: e.type === "Reach truck" ? "Assign the spare reach truck while it is out, and raise a maintenance order." : "Raise a maintenance order and rehearse the manual fallback.", improvement: null, resources: "Maintenance technician", assumptions: "Threshold 2 h per period.", href: "/performance/equipment", scenario: e.type === "Reach truck" ? "F+" : "D" });
  }
  const shortages = facts.quality.filter((q) => q.kind === "shortage" && q.at >= f.start && q.at < f.end);
  if (shortages.length || extra.openReplenishment)
    add({ key: "replenishment", priority: extra.openReplenishment ? "Critical" : "Medium", issue: "Pick faces run short", stage: STAGES.replenishment, zone: "PICK", evidence: [...(shortages.length ? [`${shortages.length} shortage days in the period`] : []), ...(extra.openReplenishment ? [`${extra.openReplenishment} replenishment tasks open now`] : [])], impact: "Picking is interrupted and dispatch is put at risk.", action: "Prioritise replenishment of the faces needed by the next wave.", improvement: null, resources: "Qualified replenishment operator, reach truck", assumptions: "Main refill after 16:00, extra before 09:00 and 11:30–13:30.", href: "/replenishment/tasks", scenario: "A" });
  const defects = facts.quality.filter((q) => q.kind === "defect" && q.attributable === "supplier" && q.at >= f.start && q.at < f.end);
  if (defects.length >= 3)
    add({ key: "supplier-quality", priority: "Medium", issue: "Repeated supplier-attributable defects", stage: STAGES.qc, zone: "QUARANTINE", evidence: [`${defects.length} inspections with defects`, `${defects.reduce((n, d) => n + d.quantity, 0)} units`], impact: "Stock is held and receiving slows.", action: "Raise the pattern with the supplier and check the affected products.", improvement: null, resources: "QC inspector, purchasing", assumptions: "Three or more in the period.", href: "/performance/quality" });
  const waitingLabour = filterActivities(facts, f).filter((a) => a.category === "wait-equipment" && a.end !== null).reduce((n, a) => n + (a.end! - a.start) / HOUR, 0);
  if (waitingLabour > 10)
    add({ key: "equipment-wait", priority: "Low", issue: "Labour waits for equipment", stage: "Workforce", zone: "CHARGING", evidence: [`${waitingLabour.toFixed(1)} person-hours waiting`], impact: "Paid time without output.", action: "Stagger pallet-truck use between waves.", improvement: `Up to ${waitingLabour.toFixed(1)} person-hours.`, resources: "Shift supervisor", assumptions: "The wait is recorded; its cause is the recorded reason.", href: "/workforce/history" });
  if (extra.openExceptions > 0)
    add({ key: "exceptions", priority: "High", issue: `${extra.openExceptions} operational exceptions are open`, stage: "Exceptions", zone: "QUARANTINE", evidence: ["Exception Centre"], impact: "Affected stock or orders cannot progress.", action: "Work the Exception Centre by severity.", improvement: null, resources: "Owner of each exception", assumptions: "None.", href: "/exceptions" });
  return out.sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority));
}
