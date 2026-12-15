import { Chart } from "@/components/analytics/chart";
import { DataTable, type Cell } from "@/components/analytics/table";
import { DataNote, Denied, Filters, InfoLink, Pair, Screen } from "@/components/analytics/ui";
import { Section } from "@/components/page-parts";
import { STAGES } from "@/domain/analytics/core";
import { departmentProductivity } from "@/domain/analytics/metrics";
import { analyticsContext, seesPeople } from "@/server/analytics/context";
import { personSummary } from "@/server/analytics/people";

export const metadata = { title: "Employee performance" };

const r = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

export default async function Performance({ searchParams }: PageProps<"/workforce/performance">) {
  const { allowed, facts, filter, window, source, user } = await analyticsContext(await searchParams, "workforce.view");
  if (!allowed || !facts) return <Denied module="workforce" current="/workforce/performance" />;
  const named = seesPeople(user.role);
  const people = facts.employees.filter((e) => !filter.department || facts.activities.some((a) => a.user === e.code && a.start >= filter.start && a.start < filter.end));
  const rows = named ? people.map((e) => personSummary(facts, filter, e)).filter((s) => s.tasks > 0).sort((a, b) => STAGES[a.employee.primary].localeCompare(STAGES[b.employee.primary]) || a.employee.name.localeCompare(b.employee.name)) : [];
  const stages = departmentProductivity(facts, filter);
  return (
    <Screen module="workforce" current="/workforce/performance" title="Employee performance" description="Grouped by primary activity and sorted by name, not ranked: people doing different work, or different samples, are not comparable.">
      <DataNote source={source} kinds={[source === "history" ? "synthetic" : "recorded", "calculated", "benchmark"]} />
      <Filters source={source} window={window} department={filter.department} />
      <Pair>
        <Section title="Output per labour hour by activity" description="Each activity keeps its own unit; do not compare bars across units." actions={<InfoLink kpi="productivity" />}>
          <DataTable search={false} head={["Activity", "Per labour hour", "Unit", "Labour hours", "Tasks", "Against standard %"]} empty="No finished work with a unit in this period." rows={stages.map((s): Cell[] => [s.label, r(s.perHour), s.unit, r(s.hours), s.samples, r(s.efficiency)])} />
        </Section>
        <Section title="Standard-hour efficiency by activity" description="Percent of the documented standard; 100 is on standard." actions={<InfoLink kpi="productivity" />}>
          <Chart kind="hbar" unit="%" summary="Efficiency by activity" data={stages.filter((s) => s.efficiency !== null).map((s) => ({ label: s.label, efficiency: r(s.efficiency) }))} series={[{ key: "efficiency", label: "Efficiency" }]} />
        </Section>
      </Pair>
      <Section title={`People with finished work (${rows.length})`} description="n is the number of finished tasks behind each row.">
        {named ? (
          <DataTable
            head={["Name", "Primary activity", "n", "Output per hour", "Unit and activity", "Efficiency %", "Without exception %", "Avg processing min", "Avg waiting min", "Utilisation %", "Delays outside control h"]}
            empty="No finished work in this period."
            rows={rows.map((s): Cell[] => [{ text: s.employee.name, href: `/workforce/people/${s.employee.code}?data=${source}` }, STAGES[s.employee.primary], s.tasks, r(s.rate?.value ?? null), s.rate ? `${s.rate.unit} (${s.rate.stage.toLowerCase()})` : null, r(s.efficiency.value), r(s.clean), r(s.processingMin), r(s.waitingMin), r(s.utilisation), r(s.outsideControlHours)])}
          />
        ) : <p className="py-4 text-sm text-muted-foreground">Individual figures are restricted to supervisors and the warehouse manager. The activity totals above are available to your role.</p>}
      </Section>
    </Screen>
  );
}
