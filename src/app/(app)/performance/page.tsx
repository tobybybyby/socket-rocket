import Link from "next/link";
import { Chart } from "@/components/analytics/chart";
import { DataNote, Denied, Filters, fmt, InfoLink, Kpi, KpiGrid, Pair, Screen, vnd } from "@/components/analytics/ui";
import { Section } from "@/components/page-parts";
import { RESERVE_POSITIONS } from "@/domain/analytics/capacity";
import { STAGE_ZONE, type Stage } from "@/domain/analytics/core";
import { costs } from "@/domain/analytics/cost";
import { bottlenecks } from "@/domain/analytics/insights";
import { departmentProductivity, kpiValues, processStages, series, type KpiKey } from "@/domain/analytics/metrics";
import { can } from "@/domain/rbac";
import { analyticsContext, one } from "@/server/analytics/context";
import { loadRates } from "@/server/analytics/service";

export const metadata = { title: "Executive performance" };

const DRILL: Record<KpiKey, string> = { fill: "/performance/outbound", otif: "/performance/outbound", accuracy: "/performance/quality", reserve: "/performance/capacity", productivity: "/workforce/performance", utilisation: "/workforce/history", cycle: "/performance/flow", throughput: "/performance/outbound", availability: "/performance/equipment" };

export default async function Executive({ searchParams }: PageProps<"/performance">) {
  const q = await searchParams;
  const { allowed, facts, filter, previous, window, source, db, user } = await analyticsContext(q, "analytics.view");
  if (!allowed || !facts) return <Denied module="performance" current="/performance" />;
  const zone = one(q, "zone") ?? "";
  const zoneStages = zone ? (Object.keys(STAGE_ZONE) as Stage[]).filter((s) => STAGE_ZONE[s] === zone) : undefined;
  const f = { ...filter, zoneStages };
  const current = kpiValues(facts, f);
  const before = kpiValues(facts, { ...previous, zoneStages });
  const data = series(facts, f);
  const rates = can(user.role, "cost.view") ? await loadRates(db) : null;
  const money = rates ? costs(facts, f, rates) : null;
  const moneyBefore = rates ? costs(facts, { ...previous, zoneStages }, rates) : null;
  const stages = processStages(facts, f);
  const constraints = bottlenecks(facts, f).slice(0, 5);
  const link = (path: string) => `${path}?data=${source}&range=${window.key}`;
  const card = (kpi: KpiKey, trendKey?: keyof (typeof data)[number]) => (
    <Kpi key={kpi} kpi={kpi} current={current[kpi]} previous={before[kpi]} trend={trendKey ? data.map((d) => d[trendKey] as number | null) : undefined} href={link(DRILL[kpi])} source={source} />
  );
  return (
    <Screen module="performance" current="/performance" title="Executive performance" description="Service, stock, labour and cost for the chosen period against the period before.">
      <DataNote source={source} kinds={[source === "history" ? "synthetic" : "recorded", "calculated", "benchmark", "assumption"]} />
      <Filters source={source} window={window} department={filter.department}>
        <label className="grid gap-1 text-xs text-muted-foreground">Zone (work)
          <select name="zone" defaultValue={zone} className="field text-foreground">
            <option value="">All</option>
            {[...new Set(Object.values(STAGE_ZONE))].map((z) => <option key={z}>{z}</option>)}
          </select>
        </label>
      </Filters>
      <KpiGrid>
        {card("fill", "fillRate")}
        {card("otif", "otif")}
        {card("accuracy", "accuracy")}
        {card("reserve", "reserve")}
        {card("productivity", "productivity")}
        {card("utilisation", "utilisation")}
        {card("cycle", "cycle")}
        <div className="panel grid content-start gap-1 border-l-4 border-l-primary px-3 py-2">
          <span className="flex justify-between text-xs font-medium text-muted-foreground">Cost per order<InfoLink kpi="costPerOrder" /></span>
          {!money ? <span className="text-sm text-muted-foreground">Restricted to the warehouse manager</span> : money.perOrder === null ? <span className="text-base text-muted-foreground">Missing cost inputs</span> : <span className="text-3xl font-semibold leading-none tabular-nums">{vnd(money.perOrder)}</span>}
          {money?.perOrder && moneyBefore?.perOrder ? <span className="text-xs text-muted-foreground">{money.perOrder >= moneyBefore.perOrder ? "+" : ""}{fmt((money.perOrder / moneyBefore.perOrder - 1) * 100)}% vs {vnd(moneyBefore.perOrder)}</span> : null}
          {money && <span className="text-xs text-muted-foreground">n = {money.orders} orders{money.partial ? " · partial: some rates missing" : ""}{money.lines.some((l) => l.status === "SYNTHETIC") ? " · synthetic rates" : ""}</span>}
          {money && <Link href={link("/performance/cost")} className="text-xs font-medium text-primary hover:underline">Drill down →</Link>}
        </div>
      </KpiGrid>
      <Pair>
        <Section title="Inbound and outbound throughput" description="Pallets received and shipped"><Chart kind="bar" unit="pallets" summary="Inbound against outbound pallets" data={data} series={[{ key: "inbound", label: "Inbound" }, { key: "outbound", label: "Outbound" }]} /></Section>
        <Section title="Planned and completed orders" description="Orders due, and those of them dispatched"><Chart kind="combo" unit="orders" summary="Planned against completed orders" data={data} series={[{ key: "completed", label: "Completed" }, { key: "planned", label: "Due", type: "line", dashed: true, colour: "#475569" }]} /></Section>
        <Section title="Utilisation and labour efficiency" description="Percent"><Chart kind="line" unit="%" summary="Utilisation and efficiency trend" data={data} series={[{ key: "utilisation", label: "Operational utilisation" }, { key: "productivity", label: "Standard-hour efficiency", dashed: true }]} /></Section>
        <Section title="Productivity by activity" description="Percent of documented standard" actions={<Link href={link("/workforce/performance")} className="text-xs text-primary hover:underline">Detail</Link>}>
          <Chart kind="hbar" unit="%" summary="Efficiency by activity" data={departmentProductivity(facts, f).filter((s) => s.efficiency !== null).map((s) => ({ label: s.label, efficiency: Math.round(s.efficiency!) }))} series={[{ key: "efficiency", label: "Efficiency" }]} />
        </Section>
        <Section title="Capacity" description={`Reserve occupancy, % of ${RESERVE_POSITIONS.toLocaleString("en-US")} positions; warning above 85`}><Chart kind="area" unit="%" summary="Reserve occupancy trend" data={data} series={[{ key: "reserve", label: "Reserve occupancy" }]} /></Section>
        <Section title="Processing time by stage" description="Average minutes per task, start to finish" actions={<Link href={link("/performance/flow")} className="text-xs text-primary hover:underline">Material flow</Link>}>
          <Chart kind="hbar" unit="min" summary="Average processing time by stage" data={stages.filter((s) => s.avg !== null).map((s) => ({ label: s.label, avg: Math.round(s.avg! * 10) / 10 }))} series={[{ key: "avg", label: "Average" }]} />
        </Section>
        <Section title="Quality and returns" description="Units found defective and lines returned"><Chart kind="bar" summary="Defects and returns" data={data} series={[{ key: "defects", label: "Defective units", colour: "#b45309" }, { key: "returns", label: "Returned lines", colour: "#7c3aed" }]} /></Section>
        <Section title="Equipment availability" description="Percent of scheduled hours not lost to failures"><Chart kind="line" unit="%" summary="Equipment availability trend" data={data} series={[{ key: "availability", label: "Availability" }]} /></Section>
        <Section title="Exceptions" description="Defects, shortages and equipment failures"><Chart kind="bar" summary="Exception trend" data={data} series={[{ key: "exceptions", label: "Events", colour: "#be185d" }]} /></Section>
        <Section title="Top constraints" actions={<Link href={`/decisions?data=${source}&range=${window.key}`} className="text-xs text-primary hover:underline">Bottleneck analysis</Link>}>
          {constraints.length ? (
            <ol className="space-y-2 text-sm">
              {constraints.map((c, i) => (
                <li key={c.stage} className="flex items-start justify-between gap-2 border-b pb-1 last:border-0">
                  <span><b>{i + 1}. {c.label}</b> <span className="text-muted-foreground">score {c.score}</span><span className="block text-xs text-muted-foreground">{c.action}</span></span>
                  <Link href={`/map?zone=${c.zone}&layer=bottlenecks`} className="shrink-0 text-xs text-primary hover:underline">Twin</Link>
                </li>
              ))}
            </ol>
          ) : <p className="py-6 text-center text-sm text-muted-foreground">No stage crosses a threshold in this period.</p>}
        </Section>
      </Pair>
    </Screen>
  );
}
