/** Zone figures for the digital twin, from the same functions as the analytics screens. */
import { HOUR, mean, SOURCES, STAGE_ZONE, type Facts, type Stage } from "../../domain/analytics/core";
import { capacityHistory, equipmentStats, filterActivities, type Filter } from "../../domain/analytics/metrics";
import type { ZoneMetrics, ZoneValue } from "../../domain/twin";

const shade = (share: number) => (share >= 0.85 ? "#c0392b" : share >= 0.6 ? "#e07b24" : share >= 0.3 ? "#e8b931" : "#4c9f70");

export function zoneMetrics(facts: Facts, f: Filter, range: string): ZoneMetrics {
  const activities = filterActivities(facts, f);
  const stages = Object.keys(STAGE_ZONE) as Stage[];
  const zones = [...new Set(Object.values(STAGE_ZONE))];
  const stageIn = (zone: string) => stages.filter((s) => STAGE_ZONE[s] === zone && activities.some((a) => a.stage === s))[0];
  const href = (zone: string) => `/performance/flow?data=${facts.source}&range=${range}${stageIn(zone) ? `&stage=${stageIn(zone)}` : ""}`;
  /** Shades are relative to the largest zone, so the legend speaks of high and low. */
  const relative = (values: [string, number | null, string][]): ZoneValue[] => {
    const max = Math.max(0, ...values.map((v) => v[1] ?? 0));
    return values.flatMap(([code, value, unit]) => (value === null || !max ? [] : [{ code, value, text: `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })} ${unit}`, colour: shade(value / max), href: href(code) }]));
  };
  const average = (zone: string, pick: (a: (typeof activities)[number]) => number | null) => {
    const list = activities.filter((a) => STAGE_ZONE[a.stage] === zone).flatMap((a) => pick(a) ?? []);
    return mean(list);
  };
  const trucks = equipmentStats(facts, f);
  const utilisation = zones.map((code): [string, number | null, string] => {
    const used = new Set(activities.filter((a) => STAGE_ZONE[a.stage] === code && a.equipment).map((a) => a.equipment));
    return [code, mean(trucks.filter((t) => used.has(t.code) && t.utilisation !== null).map((t) => t.utilisation!)), "% of available hours"];
  });
  const capacity = capacityHistory(facts, f);
  const space: [string, number][] = [["RESERVE", 0], ["INBOUND", 1], ["OUTBOUND", 2], ["WING", 3]];
  return {
    source: `${SOURCES[facts.source].label}, ${range}`,
    processing: relative(zones.map((z) => [z, average(z, (a) => (a.category === "direct" && a.end !== null ? (a.end - a.start) / 60_000 : null)), "min per task"])),
    waiting: relative(zones.map((z) => [z, average(z, (a) => (a.category === "direct" && a.queuedAt !== undefined && a.start >= a.queuedAt ? (a.start - a.queuedAt) / (HOUR / 60) : null)), "min waiting"])),
    utilisation: relative(utilisation),
    // Capacity is judged against its own limit, not against other areas.
    capacity: space.flatMap(([code, i]): ZoneValue[] => {
      const c = capacity[i];
      if (c.average === null) return [];
      const share = c.average / c.capacity;
      return [{ code, value: share * 100, text: `${(share * 100).toFixed(1)}% of ${c.capacity} ${c.unit}`, colour: shade(share), href: `/performance/capacity?data=${facts.source}&range=${range}` }];
    }),
  };
}
