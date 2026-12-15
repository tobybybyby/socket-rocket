import Link from "next/link";
import { Grid } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { Section } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { METHODS, type Method } from "@/domain/outbound";
import { appNow, getDb } from "@/server/db";
import { atHour, dayKey } from "@/server/outbound/core";
import { dayScenario, kpis, type KpiFilter } from "@/server/outbound/views";

export const metadata = { title: "Outbound performance" };

export default async function Analytics(props: PageProps<"/outbound/analytics">) {
  const q = (await props.searchParams) as { from?: string; to?: string; wave?: string; customer?: string; method?: string; employee?: string };
  const db = await getDb();
  const now = await appNow();
  const date = (v: string | undefined, fallback: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? "") ? v! : fallback);
  const from = date(q.from, dayKey(now));
  const to = date(q.to, from);
  const filter: KpiFilter = {
    from: atHour(from, 0), to: atHour(to, 24), waveCode: q.wave || undefined, method: q.method || undefined,
    customerId: Number(q.customer) || undefined, userId: Number(q.employee) || undefined,
  };
  const [rows, waves, customers, users] = await Promise.all([
    kpis(db, now, filter),
    db.wave.findMany({ orderBy: { code: "desc" }, take: 20 }),
    db.customer.findMany({ orderBy: { code: "asc" } }),
    db.user.findMany({ where: { role: { in: ["PICKER", "FORKLIFT_OPERATOR"] } }, orderBy: { code: "asc" } }),
  ]);
  // Trend: the same measures for each of the seven days ending on the last day chosen.
  const days = Array.from({ length: 7 }, (_, i) => dayKey(atHour(to, 12 - (6 - i) * 24)));
  const history = await Promise.all(days.map((d) => kpis(db, now, { ...filter, from: atHour(d, 0), to: atHour(d, 24) })));
  const select = (name: string, label: string, value: string | undefined, options: [string, string][]) => (
    <Field label={label}>
      <select name={name} defaultValue={value ?? ""} className="field">
        <option value="">All</option>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </Field>
  );
  const peak = [
    { name: "Standard day", ...dayScenario({ lines: 4000, orders: 200, staff: 14, pickers: 10, packers: 2 }), staff: 14, lines: 4000 },
    { name: "Q4 peak, standard staff", ...dayScenario({ lines: 5200, orders: 260, staff: 14, pickers: 10, packers: 2 }), staff: 14, lines: 5200 },
    { name: "Q4 peak, 18 staff", ...dayScenario({ lines: 5200, orders: 260, staff: 18, pickers: 13, packers: 3 }), staff: 18, lines: 5200 },
  ];

  return (
    <>
      <ModuleHeader module="outbound" current="/outbound/analytics" title="Outbound performance" description="Computed from recorded events only. A dash means there is no sample for the period. Category and zone follow the picking method." />
      <form className="panel flex flex-wrap items-end gap-3 p-3">
        <Field label="From"><input type="date" name="from" defaultValue={from} className="field" /></Field>
        <Field label="To"><input type="date" name="to" defaultValue={to} className="field" /></Field>
        {select("wave", "Wave", q.wave, waves.map((w) => [w.code, w.code]))}
        {select("customer", "Customer", q.customer, customers.map((c) => [String(c.id), c.name]))}
        {select("method", "Method and zone", q.method, (Object.keys(METHODS) as Method[]).map((m) => [m, METHODS[m]]))}
        {select("employee", "Employee", q.employee, users.map((u) => [String(u.id), u.name]))}
        <Button type="submit">Apply</Button>
      </form>
      <Section title="Measures" description={`${from} to ${to}. Planning benchmarks are design assumptions, not measured results.`}>
        <Grid
          head={["Measure", "Actual", "Sample", "Last 7 days", "Benchmark", "Definition", "Records"]}
          empty="No measures."
          rows={rows.map((k, i) => [
            <span key="l" className="font-medium">{k.label}</span>,
            <span key="v" className="text-lg font-semibold tabular-nums">{k.value ?? "–"} <span className="text-xs font-normal">{k.value === null ? "" : k.unit}</span></span>,
            <span key="s" className="text-xs">{k.sample}</span>,
            <span key="t" className="whitespace-nowrap text-xs tabular-nums" title={days.join(", ")}>{history.map((h) => h[i].value ?? "–").join(" · ")}</span>,
            <span key="b" className="text-xs">{k.benchmark ?? "None stated"}</span>,
            <span key="d" className="text-xs">{k.definition} Source: stored transactions and task times.</span>,
            <Link key="r" href={k.href} className="text-xs text-primary underline">View</Link>,
          ])}
        />
      </Section>
      <Section title="Full-day planning comparison" description="An aggregate calculation at planning rates, not a measurement: more people do not remove every limit.">
        <Grid
          head={["Scenario", "Lines", "Direct staff", "Picking hours need / have", "Backlog lines", "Packing hours need / have", "Refill pallets", "Vehicle trips / capacity", "Staging peak", "Deadlines"]}
          empty=""
          rows={peak.map((p) => [p.name, p.lines, p.staff, `${p.pickHours.toFixed(1)} / ${p.pickCapacity.toFixed(1)}`, p.backlogLines, `${p.packHours.toFixed(1)} / ${p.packCapacity.toFixed(1)}`, p.refills, `${p.trips} / ${p.tripCapacity}`, `${p.stagingPeak}%`, p.onTime ? "Met at plan rates" : "At risk"])}
        />
      </Section>
    </>
  );
}
