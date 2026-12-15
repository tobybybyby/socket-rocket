import { DataTable, type Cell } from "@/components/analytics/table";
import { Screen } from "@/components/analytics/ui";
import { Section } from "@/components/page-parts";
import { KPI_DICTIONARY } from "@/domain/analytics/dictionary";
import { requireUser } from "@/server/session";

export const metadata = { title: "KPI dictionary" };

export default async function Dictionary() {
  await requireUser();
  return (
    <Screen module="decisions" current="/decisions/kpi" title="KPI dictionary" description="One definition for every indicator, used by the dashboards, the reports, the Control Tower and the digital twin.">
      <Section title={`Index (${KPI_DICTIONARY.length})`}>
        <DataTable pageSize={40} head={["Name", "Category", "Formula", "Unit", "Direction"]} rows={KPI_DICTIONARY.map((k): Cell[] => [{ text: k.name, href: `/decisions/kpi#${k.key}` }, k.category, k.formula, k.unit, k.direction])} />
      </Section>
      {KPI_DICTIONARY.map((k) => (
        <div key={k.key} id={k.key} className="scroll-mt-4">
          <Section title={k.name} description={k.purpose}>
            <dl className="grid gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[10rem_1fr]">
              {([["Category", k.category], ["Formula", k.formula], ["Numerator", k.numerator], ["Denominator", k.denominator], ["Unit", k.unit], ["Data source", k.source], ["Update frequency", k.frequency], ["Filters", k.filters], ["Benchmark", k.benchmark], ["Benchmark source", k.benchmarkSource], ["Target", k.target === undefined ? "None documented" : `${k.target} ${k.unit}`], ["Direction", k.direction], ["Exclusions", k.exclusions], ["Limitations", k.limitations]] as const).map(([a, b]) => <div key={a} className="contents"><dt className="text-muted-foreground">{a}</dt><dd>{b}</dd></div>)}
            </dl>
          </Section>
        </div>
      ))}
    </Screen>
  );
}
