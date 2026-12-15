import Link from "next/link";
import { PrintButton } from "@/components/analytics/action-form";
import { DataTable } from "@/components/analytics/table";
import { DataNote, Denied, Filters, Screen } from "@/components/analytics/ui";
import { Section } from "@/components/page-parts";
import { analyticsContext, one } from "@/server/analytics/context";
import { buildReport, REPORTS, type ReportKey } from "@/server/analytics/reports";
import { cn } from "@/lib/utils";

export const metadata = { title: "Historical reports" };

export default async function Reports({ searchParams }: PageProps<"/decisions/reports">) {
  const q = await searchParams;
  const asked = one(q, "report");
  const key: ReportKey = asked && asked in REPORTS ? (asked as ReportKey) : "daily";
  const { allowed, facts, filter, previous, window, source, db, user } = await analyticsContext({ ...q, range: one(q, "range") ?? REPORTS[key].range }, "analytics.view");
  if (!allowed || !facts) return <Denied module="decisions" current="/decisions/reports" />;
  const report = await buildReport(db, facts, key, filter, previous, user.role);
  const query = new URLSearchParams({ report: key, data: source, range: window.key, ...(filter.department ? { dept: filter.department } : {}), ...(window.key === "custom" ? { from: one(q, "from") ?? "", to: one(q, "to") ?? "" } : {}) });
  return (
    <Screen module="decisions" current="/decisions/reports" title="Historical reports" description="Management reports for a chosen period, with the same figures as the dashboards.">
      <p className="hidden border-b pb-2 text-sm font-semibold print:block">SOCKET-ROCKET WMS · Electrical Distribution Intelligence</p>
      <nav aria-label="Report" className="flex flex-wrap gap-1 print:hidden">
        {Object.entries(REPORTS).map(([k, v]) => <Link key={k} href={`/decisions/reports?report=${k}&data=${source}`} aria-current={k === key ? "true" : undefined} className={cn("rounded-md border px-2 py-1 text-xs", k === key && "bg-primary text-primary-foreground")}>{v.title.replace(" report", "")}</Link>)}
      </nav>
      <DataNote source={source} kinds={[source === "history" ? "synthetic" : "recorded", "calculated", "benchmark", "assumption"]} />
      <Filters source={source} window={window} department={filter.department}><input type="hidden" name="report" value={key} /></Filters>
      <div className="flex flex-wrap gap-2 print:hidden">
        <a href={`/api/analytics/export?${query}&format=csv`} className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">Export CSV</a>
        <a href={`/api/analytics/export?${query}&format=xls`} className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">Export for Excel</a>
        <PrintButton />
      </div>
      <Section title={report.title}>
        <dl className="grid gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[10rem_1fr]">{report.meta.map(([a, b]) => <div key={a} className="contents"><dt className="text-muted-foreground">{a}</dt><dd>{b}</dd></div>)}</dl>
      </Section>
      {report.tables.map((t) => <Section key={t.name} title={t.name}><DataTable search={false} pageSize={60} head={t.head} rows={t.rows} empty="Nothing in this period." /></Section>)}
      <Section title="KPI definitions">
        <dl className="space-y-1 text-sm">{report.definitions.map(([a, b]) => <div key={a}><dt className="inline font-medium">{a}: </dt><dd className="inline">{b}</dd></div>)}</dl>
      </Section>
    <p className="hidden border-t pt-2 text-xs print:block">Prepared with SOCKET-ROCKET Warehouse Management System. Demonstration data.</p>
    </Screen>
  );
}
