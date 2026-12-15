import { Chart } from "@/components/analytics/chart";
import { DataTable, type Cell } from "@/components/analytics/table";
import { DataNote, Denied, Filters, fmt, Heatmap, InfoLink, Kpi, KpiGrid, Pair, Screen } from "@/components/analytics/ui";
import { Section } from "@/components/page-parts";
import { CATEGORIES, departmentOf, DEPARTMENTS, type Category } from "@/domain/analytics/core";
import { buckets, delayReasons, hourlyHeat, kpiValues, timeFor } from "@/domain/analytics/metrics";
import { analyticsContext } from "@/server/analytics/context";
import { CATEGORY_SERIES, hoursRow } from "@/server/analytics/people";

export const metadata = { title: "Workforce history" };

export default async function History({ searchParams }: PageProps<"/workforce/history">) {
  const { allowed, facts, filter, previous, window, source } = await analyticsContext(await searchParams, "workforce.view");
  if (!allowed || !facts) return <Denied module="workforce" current="/workforce/history" />;
  const time = timeFor(facts, filter);
  const now = kpiValues(facts, filter);
  const before = kpiValues(facts, previous);
  const trend = buckets(filter).map((b) => {
    const t = timeFor(facts, { ...filter, ...b });
    const round = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
    return { ...hoursRow(b.label, t.total), directPct: round(t.direct), operationalPct: round(t.operational) };
  });
  // Each person's time belongs to the department of their primary activity.
  const byDepartment = Object.keys(DEPARTMENTS).map((d) => {
    const total = Object.fromEntries((Object.keys(CATEGORIES) as Category[]).map((c) => [c, 0])) as Record<Category, number>;
    for (const [code, t] of time.byUser) {
      const e = facts.employees.find((p) => p.code === code);
      if (e && departmentOf(e.primary) === d) for (const c of Object.keys(total) as Category[]) total[c] += t[c];
    }
    return { d, total };
  }).filter((x) => Object.values(x.total).some(Boolean));
  // The single day shift compared by half: wave 1 and wave 2.
  const halves = ([["07:00–12:00", 7, 12], ["12:00–16:00", 12, 16]] as const).map(([label, from, to]) => {
    const half = { ...facts, shifts: facts.shifts.map((s) => { const midnight = s.start - 7 * 3_600_000; return { ...s, start: midnight + from * 3_600_000, end: midnight + to * 3_600_000 }; }) };
    return hoursRow(label, timeFor(half, filter).total);
  });
  const waits = delayReasons(facts, filter);
  const heat = hourlyHeat(facts, filter, ["direct", "travel", "support"]);
  const waiting = hourlyHeat(facts, filter, ["wait-inventory", "wait-equipment", "downtime"]);
  return (
    <Screen module="workforce" current="/workforce/history" title="Workforce history" description="How scheduled time was spent. Every minute is counted once, in the highest-priority activity recorded for it.">
      <DataNote source={source} kinds={[source === "history" ? "synthetic" : "recorded", "calculated", "assumption"]} />
      <Filters source={source} window={window} department={filter.department} />
      <KpiGrid>
        <Kpi kpi="utilisation" current={now.utilisation} previous={before.utilisation} href="#time" source={source} />
        <Kpi kpi="productivity" current={now.productivity} previous={before.productivity} href="/workforce/performance" source={source} />
        <div className="panel px-3 py-2"><span className="flex justify-between text-xs text-muted-foreground">Direct utilisation<InfoLink kpi="directUtilisation" /></span><b className="block text-3xl tabular-nums">{time.direct === null ? "–" : `${fmt(time.direct)}%`}</b><span className="text-xs text-muted-foreground">Waiting {fmt(time.waiting)}% · travel {fmt(time.travel)}% of net time</span></div>
        <div className="panel px-3 py-2"><span className="block text-xs text-muted-foreground">Classification coverage</span><b className="block text-3xl tabular-nums">{time.coverage === null ? "–" : `${fmt(time.coverage)}%`}</b><span className="text-xs text-muted-foreground">Net eligible = scheduled − breaks − training. Direct = direct ÷ net. Operational = (direct + travel + support) ÷ net.</span></div>
      </KpiGrid>
      <Section title="Time distribution over time" description="Hours" className="scroll-mt-4"><div id="time"><Chart kind="stacked" unit="h" height={300} summary="Hours by category per period" data={trend} series={CATEGORY_SERIES} /></div></Section>
      <Pair>
        <Section title="Utilisation trend"><Chart kind="line" unit="%" summary="Direct and operational utilisation" data={trend} series={[{ key: "directPct", label: "Direct" }, { key: "operationalPct", label: "Operational" }]} /></Section>
        <Section title="By department"><Chart kind="hbar" unit="h" summary="Hours by department" data={byDepartment.map((x) => hoursRow(x.d, x.total))} series={CATEGORY_SERIES} /></Section>
        <Section title="First and second half of the shift" description="One day shift is operated"><Chart kind="hbar" height={180} unit="h" summary="Shift halves" data={halves} series={CATEGORY_SERIES} /></Section>
        <Section title="Waiting by reason" description="Hours, with cumulative share">
          <DataTable search={false} head={["Reason", "Hours", "Cumulative %"]} empty="No waiting with a recorded reason." rows={waits.map((w): Cell[] => [w.reason, w.hours, w.cumulative])} />
        </Section>
        <Section title="Working minutes by hour and department"><Heatmap {...heat} unit="Minutes of direct, travel and supporting work" /></Section>
        <Section title="Waiting minutes by hour and department"><Heatmap {...waiting} unit="Minutes waiting for stock or equipment, or down" /></Section>
      </Pair>
      <Section title="Availability by zone" description={`Active direct staff whose home area is the zone (${facts.employees.filter((e) => e.rostered).length} rostered)`}>
        <DataTable search={false} head={["Zone", "Rostered", "Station support", "Activities covered"]} rows={[...new Set(facts.employees.map((e) => e.zone))].map((z): Cell[] => {
          const here = facts.employees.filter((e) => e.zone === z);
          return [{ text: z, href: `/map?zone=${z}&layer=workforce` }, here.filter((e) => e.rostered).length, here.filter((e) => !e.rostered).length, new Set(here.flatMap((e) => [e.primary, ...e.secondary])).size];
        })} />
      </Section>
    </Screen>
  );
}
