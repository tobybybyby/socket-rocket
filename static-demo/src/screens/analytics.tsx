/**
 * Workforce Management, Performance Analytics and Decision Support in the browser. The figures come
 * from the same pure calculations as the full application, applied to the synthetic 365-day history
 * generated in this page. Cost screens need entered rates and shift edits need the ledger's audit log:
 * those are explained rather than faked.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Chart } from "@/components/analytics/chart";
import { Gantt, type GanttRow } from "@/components/analytics/gantt";
import { Simulator, type Saved } from "@/components/analytics/simulator";
import { DataTable, type Cell } from "@/components/analytics/table";
import { DataNote, fmt, Kpi, KpiGrid, Pair, Screen } from "@/components/analytics/ui";
import { Section } from "@/components/page-parts";
import { ANALYTICS_RANGES } from "@/domain/analytics/period";
import { expansion } from "@/domain/analytics/capacity";
import { DEPARTMENTS, STAGES, STAGE_ZONE, performanceEfficiency, type Employee, type Facts, type Stage } from "@/domain/analytics/core";
import { KPI_DICTIONARY } from "@/domain/analytics/dictionary";
import { bottlenecks, PRIORITIES, recommendations } from "@/domain/analytics/insights";
import { capacityHistory, departmentProductivity, equipmentStats, filterActivities, kpiValues, processStages, series, type KpiKey } from "@/domain/analytics/metrics";
import { isoDay } from "@/domain/period";
import { standardPlan } from "@/server/analytics/workforce";
import { filterFrom, useFacts } from "../analytics-store";
import { useTables } from "../data";
import { readLocal, writeLocal } from "../local";
import { listScenarios } from "../shims/analytics-actions";
import { ErrorNote, Loading, Restricted } from "./common";

type Module = "performance" | "workforce" | "decisions";

function Filters({ path, window, department }: { path: string; window: ReturnType<typeof filterFrom>["window"]; department?: string }) {
  const router = useRouter();
  const q = useSearchParams();
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(q);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    router.push(`${path}?${next}`);
  };
  return (
    <div className="panel flex flex-wrap items-end gap-3 p-3 print:hidden">
      <label className="grid gap-1 text-xs text-muted-foreground">Data source
        <select className="field text-foreground" value="history" onChange={() => {}} aria-label="Data source"><option value="history">Synthetic history (365 days)</option></select>
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">Period
        <select className="field text-foreground" value={window.key} onChange={(e) => set({ range: e.target.value })}>
          {Object.entries(ANALYTICS_RANGES).filter(([k]) => k !== "custom").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">Department
        <select className="field text-foreground" value={department ?? ""} onChange={(e) => set({ dept: e.target.value })}>
          <option value="">All</option>
          {Object.keys(DEPARTMENTS).map((d) => <option key={d}>{d}</option>)}
        </select>
      </label>
      <p className="w-full text-xs text-muted-foreground">{isoDay(window.start)} to {isoDay(Math.max(window.start, window.end - 1))}{window.partial ? " (still running: compared with the same elapsed part of the period before)" : ""}</p>
    </div>
  );
}

const Note = () => <DataNote source="history" kinds={["synthetic", "calculated", "benchmark", "assumption"]} extra="Generated in your browser from a fixed seed. The full application also offers the recorded source." />;

function useScreen(path: string) {
  const q = useSearchParams();
  const f = useFacts();
  const ready = f.facts ? { facts: f.facts, people: f.people!, ...filterFrom(q, f.facts.now) } : null;
  return { ready, error: f.error, q, path };
}

const DAY_NOW = Date.now();
const DRILL: Record<KpiKey, string> = { fill: "/performance/outbound", otif: "/performance/outbound", accuracy: "/performance/quality", reserve: "/performance/capacity", productivity: "/workforce/performance", utilisation: "/workforce/history", cycle: "/performance/outbound", throughput: "/performance/outbound", availability: "/performance/equipment" };

// ───────────── Performance ─────────────

export function Performance({ path }: { path: string }) {
  const { ready, error } = useScreen(path);
  if (error) return <ErrorNote message={error} />;
  if (!ready) return <Loading what="the synthetic history" />;
  const { facts, filter, previous, window } = ready;
  const sub = path.split("/")[2] ?? "";
  const titles: Record<string, string> = { "": "Executive performance", inbound: "Inbound", outbound: "Outbound", flow: "Material flow", capacity: "Capacity and utilisation", inventory: "Inventory", quality: "Quality and returns", equipment: "Equipment", cost: "Cost" };
  const title = titles[sub] ?? "Performance";
  const scoped = sub === "inbound" ? { ...filter, department: "Inbound" } : sub === "outbound" ? { ...filter, department: filter.department ?? undefined } : filter;
  const current = kpiValues(facts, scoped);
  const before = kpiValues(facts, { ...previous, department: scoped.department });
  const data = series(facts, scoped);
  const card = (kpi: KpiKey, trend?: keyof (typeof data)[number]) => <Kpi key={kpi} kpi={kpi} current={current[kpi]} previous={before[kpi]} trend={trend ? data.map((d) => d[trend] as number | null) : undefined} href={DRILL[kpi]} source="history" />;
  const stages = processStages(facts, scoped);
  return (
    <Screen module="performance" current={path} title={title} description="Service, stock, labour and equipment for the chosen period against the period before.">
      <Note />
      <Filters path={path} window={window} department={filter.department} />
      {sub === "" && (
        <>
          <KpiGrid>{card("fill", "fillRate")}{card("otif", "otif")}{card("accuracy", "accuracy")}{card("reserve", "reserve")}{card("productivity", "productivity")}{card("utilisation", "utilisation")}{card("cycle", "cycle")}{card("availability", "availability")}</KpiGrid>
          <Pair>
            <Section title="Pallets in and out"><div className="p-3"><Chart kind="bar" data={data} series={[{ key: "inbound", label: "Inbound pallets" }, { key: "outbound", label: "Outbound pallets" }]} height={240} summary="Inbound and outbound pallets per period" /></div></Section>
            <Section title="Service levels"><div className="p-3"><Chart kind="line" data={data} series={[{ key: "fillRate", label: "Fill rate" }, { key: "otif", label: "OTIF" }]} unit="%" height={240} summary="Fill rate and OTIF per period" /></div></Section>
          </Pair>
          <Section title="Constraints this period" description="Score = 40 waiting + 35 blocked time + 25 open work."><div className="p-3"><DataTable search={false} head={["Stage", "Zone", "Score", "Avg wait, min", "Blocked, h", "Open tasks"]} rows={bottlenecks(facts, filter).slice(0, 5).map((b) => [b.label, b.zone, Math.round(b.score), b.waitMin === null ? null : Math.round(b.waitMin), Math.round(b.blockedHours * 10) / 10, b.wip])} /></div></Section>
        </>
      )}
      {(sub === "inbound" || sub === "outbound") && (
        <>
          <KpiGrid>{sub === "inbound" ? <>{card("reserve", "reserve")}{card("productivity", "productivity")}{card("utilisation", "utilisation")}</> : <>{card("fill", "fillRate")}{card("otif", "otif")}{card("cycle", "cycle")}{card("throughput")}</>}</KpiGrid>
          <Section title={sub === "inbound" ? "Inbound pallets" : "Orders planned and completed"}><div className="p-3"><Chart kind="bar" data={data} series={sub === "inbound" ? [{ key: "inbound", label: "Inbound pallets" }] : [{ key: "planned", label: "Due orders" }, { key: "completed", label: "Dispatched" }]} height={260} summary="Volumes per period" /></div></Section>
          <Section title="Stage performance"><div className="p-3"><DataTable head={["Stage", "Done", "Avg processing, min", "Avg wait, min", "Blocked, min"]} rows={stages.filter((s) => (sub === "inbound" ? ["unloading", "qc", "putaway"] : ["pick-carton", "pick-flow", "pick-wire", "packing", "kitting", "staging", "loading"]).includes(s.stage)).map((s) => [STAGES[s.stage], s.tasks, s.avg === null ? null : Math.round(s.avg * 10) / 10, s.wait === null ? null : Math.round(s.wait * 10) / 10, Math.round(s.blocked)])} /></div></Section>
        </>
      )}
      {sub === "flow" && <Section title="Stages of the material flow"><div className="p-3"><DataTable head={["Stage", "Zone", "Done", "Open", "Queue", "Avg wait, min", "Avg processing, min"]} rows={stages.map((s) => [STAGES[s.stage], STAGE_ZONE[s.stage], s.tasks, s.wip, s.queue, s.wait === null ? null : Math.round(s.wait * 10) / 10, s.avg === null ? null : Math.round(s.avg * 10) / 10])} /></div></Section>}
      {sub === "capacity" && (
        <>
          <Section title="Capacity against use"><div className="p-3"><DataTable search={false} head={["Resource", "Capacity", "Unit", "Average", "Peak", "Latest", "Days above 85%"]} rows={capacityHistory(facts, filter).map((c) => [c.label, c.capacity, c.unit, c.average === null ? null : Math.round(c.average), c.peak, c.latest, c.above85])} /></div></Section>
          <Section title="Reserve occupancy"><div className="p-3"><Chart kind="line" data={data} series={[{ key: "reserve", label: "Reserve occupancy" }]} unit="%" height={240} summary="Reserve storage occupancy per period" /></div></Section>
          <Section title="Expansion headroom" description="At the peak planning load of 643 pallets (design basis)."><div className="p-3"><DataTable search={false} head={["Phase", "Positions", "Utilisation, %", "Headroom"]} rows={expansion(643).map((e) => [e.phase, e.positions, Math.round(e.utilisation), e.headroom])} /></div></Section>
        </>
      )}
      {sub === "inventory" && <><KpiGrid>{card("accuracy", "accuracy")}{card("reserve", "reserve")}</KpiGrid><Section title="Accuracy and reserve occupancy"><div className="p-3"><Chart kind="line" data={data} series={[{ key: "accuracy", label: "Inventory accuracy" }, { key: "reserve", label: "Reserve occupancy" }]} unit="%" height={260} summary="Accuracy and occupancy per period" /></div></Section></>}
      {sub === "quality" && <Section title="Returns, defects and exceptions"><div className="p-3"><Chart kind="bar" data={data} series={[{ key: "returns", label: "Returned units" }, { key: "defects", label: "Defective units" }, { key: "exceptions", label: "Exceptions" }]} height={280} summary="Quality events per period" /></div></Section>}
      {sub === "equipment" && <><KpiGrid>{card("availability", "availability")}</KpiGrid><Section title="Equipment availability"><div className="p-3"><DataTable head={["Equipment", "Type", "Availability, %", "Unplanned downtime, h", "Failures", "MTBF, h", "MTTR, h"]} rows={equipmentStats(facts, filter).map((e) => [e.code, e.type, e.availability === null ? null : Math.round(e.availability * 10) / 10, Math.round(e.unplanned * 10) / 10, e.failures, e.mtbf === null ? null : Math.round(e.mtbf), e.mttr === null ? null : Math.round(e.mttr * 10) / 10])} /></div></Section></>}
      {sub === "cost" && <Restricted title="Cost needs entered rates">Cost figures use labour, equipment and space rates that a warehouse manager enters in the full application; the dataset here holds none, so no cost is shown rather than an invented one. See <Link href="/decisions/kpi" className="font-medium text-primary hover:underline">the KPI dictionary</Link> for the formulas.</Restricted>}
    </Screen>
  );
}

// ───────────── Workforce ─────────────

const GROUPS: Record<string, string> = { PICKER: "Pickers", PACKING_VAS_OPERATOR: "Packing and VAS", DISPATCH_OFFICER: "Dispatch", FORKLIFT_OPERATOR: "Forklift", RECEIVING_OPERATOR: "Receiving", QC_INSPECTOR: "QC" };

export function Workforce({ path }: { path: string }) {
  const { ready, error } = useScreen(path);
  const tables = useTables();
  if (error) return <ErrorNote message={error} />;
  if (!ready || !tables.data) return <Loading what="the synthetic history" />;
  const { facts, people, filter, window } = ready;
  const sub = path.split("/")[2] ?? "";
  const roster = people.filter((p) => p.rostered);
  return (
    <Screen module="workforce" current={path} title="Workforce Management" description="People, skills, shifts and labour requirements.">
      <Note />
      {sub === "" && (
        <>
          <KpiGrid>
            <div className="panel border-l-4 border-l-primary px-3 py-2"><span className="text-xs text-muted-foreground">Rostered today</span><p className="text-3xl font-semibold">{roster.length}</p></div>
            <div className="panel border-l-4 border-l-primary px-3 py-2"><span className="text-xs text-muted-foreground">Employee accounts</span><p className="text-3xl font-semibold">{people.length}</p></div>
            <div className="panel border-l-4 border-l-primary px-3 py-2"><span className="text-xs text-muted-foreground">Pickers rostered</span><p className="text-3xl font-semibold">{roster.filter((p) => p.role === "PICKER").length}</p></div>
            <div className="panel border-l-4 border-l-primary px-3 py-2"><span className="text-xs text-muted-foreground">Tasks in dataset</span><p className="text-3xl font-semibold">{tables.data.tasks.length}</p></div>
          </KpiGrid>
          <Section title="Roster by role"><div className="p-3"><Chart kind="hbar" x="label" data={Object.entries(GROUPS).map(([role, label]) => ({ label, people: roster.filter((p) => p.role === role).length })).filter((d) => d.people)} series={[{ key: "people", label: "Rostered" }]} height={240} summary="Rostered people per role" /></div></Section>
        </>
      )}
      {sub === "people" && <Section title="Employee directory" description="Synthetic employees. Codes and roles only; no personal data."><div className="p-3"><DataTable head={["Code", "Name", "Role", "Primary work", "Other skills", "Zone", "Rostered"]} rows={people.map((p) => [p.code, p.name, GROUPS[p.role] ?? p.role, STAGES[p.primary], p.secondary.map((s) => STAGES[s]).join(", ") || null, p.zone, p.rostered ? "Yes" : "No"])} /></div></Section>}
      {sub === "performance" && (
        <>
          <Section title="Output per labour hour"><div className="p-3"><DataTable search={false} head={["Work", "Department", "Quantity", "Unit", "Hours", "Per hour", "Efficiency, %"]} rows={departmentProductivity(facts, filter).map((p) => [p.label, p.department, Math.round(p.quantity), p.unit, Math.round(p.hours * 10) / 10, p.perHour === null ? null : Math.round(p.perHour * 10) / 10, p.efficiency === null ? null : Math.round(p.efficiency)])} /></div></Section>
          <Filters path={path} window={window} department={filter.department} />
          <Section title="By employee" description="Standard hours earned ÷ actual hours, only on work that has a standard."><div className="p-3"><DataTable head={["Code", "Name", "Role", "Efficiency, %", "Samples"]} rows={roster.map((p) => { const e = performanceEfficiency(filterActivities(facts, { ...filter, user: p.code })); return [p.code, p.name, GROUPS[p.role] ?? p.role, e.value === null ? null : Math.round(e.value), e.samples]; })} /></div></Section>
        </>
      )}
      {sub === "planning" && <Planning people={people} />}
      {sub === "assignment" && (
        <>
          <Restricted title="Assignments are read-only here">Assigning and moving tasks writes to the full application&apos;s task table and audit log. The tasks of the synthetic day are listed below.</Restricted>
          <Section title="Tasks in the dataset"><div className="p-3"><DataTable head={["Task", "Type", "Status", "Assigned to", "SKU", "Qty", "From", "To"]} rows={tables.data.tasks.slice(0, 400).map((t) => [Number(t.id), String(t.type), String(t.status), (t.assignee as string) ?? null, (t.sku as string) ?? null, Number(t.quantity ?? 0), (t.from as string) ?? null, (t.to as string) ?? null])} /></div></Section>
        </>
      )}
      {sub === "requirements" && <SimulatorBox mode="requirements" />}
      {sub === "history" && (
        <>
          <Filters path={path} window={window} department={filter.department} />
          <Section title="Utilisation and productivity"><div className="p-3"><Chart kind="line" data={series(facts, filter)} series={[{ key: "utilisation", label: "Utilisation" }, { key: "productivity", label: "Productivity" }]} unit="%" height={280} summary="Labour utilisation and productivity per period" /></div></Section>
        </>
      )}
    </Screen>
  );
}

function Planning({ people }: { people: Employee[] }) {
  const rows: GanttRow[] = useMemo(() => {
    const blocks = standardPlan(people);
    return people.filter((p) => p.rostered).map((p) => ({
      user: p.code, name: p.name, conflicts: [],
      blocks: blocks.filter((b) => b.user === p.code).map((b, index) => ({ index: blocks.indexOf(b) + index * 0, label: b.stage === "break" ? "Break" : STAGES[b.stage as Stage], startMin: b.startMin, endMin: b.endMin, rest: b.stage === "break", equipment: b.equipment })),
    }));
  }, [people]);
  return (
    <>
      <Restricted title="The standard day, read-only">Moving a block saves a plan in the full application. This is the standard plan that follows the accepted wave schedule.</Restricted>
      <Section title="Standard shift plan"><div className="p-3"><Gantt day={isoDay(DAY_NOW)} rows={rows} editable={false} /></div></Section>
    </>
  );
}

// ───────────── Decision support ─────────────

function SimulatorBox({ mode }: { mode: "requirements" | "scenarios" }) {
  const [saved, setSaved] = useState<Saved[]>(() => listScenarios() as unknown as Saved[]);
  useEffect(() => {
    const refresh = () => setSaved(listScenarios() as unknown as Saved[]);
    window.addEventListener("sr:local", refresh);
    return () => window.removeEventListener("sr:local", refresh);
  }, []);
  return (
    <>
      <p className="panel p-3 text-xs text-muted-foreground">A scenario is arithmetic on the inputs shown. It reads no stock and writes none. Saved scenarios stay in this browser.</p>
      <Simulator mode={mode} saved={saved} canSave rates={null} />
    </>
  );
}

export function Decisions({ path }: { path: string }) {
  const { ready, error } = useScreen(path);
  const tables = useTables();
  const [reviews, setReviews] = useState<Record<string, string>>(() => readLocal("reviews", {}));
  if (path === "/decisions/simulator") {
    return <Screen module="decisions" current={path} title="What-if simulator" description="Change demand, people, rates, equipment or space and compare with a baseline."><SimulatorBox mode="scenarios" /></Screen>;
  }
  if (path === "/decisions/kpi") {
    return <Screen module="decisions" current={path} title="KPI dictionary" description="Every figure on the analytics screens, its formula and its limits."><div className="panel p-3"><DataTable head={["KPI", "Category", "Formula", "Unit", "Direction", "Limitations"]} rows={KPI_DICTIONARY.map((k) => [k.name, k.category, k.formula, k.unit, k.direction, k.limitations])} /></div></Screen>;
  }
  if (error) return <ErrorNote message={error} />;
  if (!ready || !tables.data) return <Loading what="the synthetic history" />;
  const { facts, filter, window } = ready;
  const sub = path.split("/")[2] ?? "";
  const open = tables.data.exceptions.filter((e) => e.status === "OPEN").length;
  const recs = recommendations(facts, filter, { openReplenishment: tables.data.tasks.filter((t) => t.type === "REPLENISHMENT" && t.status === "OPEN").length, openExceptions: open });
  const review = (key: string, status: string) => { const next = { ...reviews, [key]: status }; setReviews(next); writeLocal("reviews", next); };
  return (
    <Screen module="decisions" current={path} title={sub === "recommendations" ? "Recommendations" : sub === "reports" ? "Historical reports" : "Bottleneck analysis"} description="Evidence-based findings from the chosen period.">
      <Note />
      <Filters path={path} window={window} department={filter.department} />
      {sub === "" && <Section title="Where work waits" description="Score = 40 waiting + 35 blocked time + 25 open work."><div className="space-y-3 p-3"><Chart kind="hbar" x="label" data={bottlenecks(facts, filter).slice(0, 8).map((b) => ({ label: b.label, score: Math.round(b.score) }))} series={[{ key: "score", label: "Constraint score" }]} height={280} summary="Constraint score by stage" /><DataTable search={false} head={["Stage", "Score", "Workload", "Avg wait, min", "Blocked, h", "Open", "Suggested action"]} rows={bottlenecks(facts, filter).slice(0, 8).map((b) => [b.label, Math.round(b.score), `${fmt(b.workload, 0)} ${b.unit}`, b.waitMin === null ? null : Math.round(b.waitMin), Math.round(b.blockedHours * 10) / 10, b.wip, b.action])} /></div></Section>}
      {sub === "recommendations" && (
        <div className="space-y-3">
          {PRIORITIES.flatMap((p) => recs.filter((r) => r.priority === p)).map((r) => (
            <article key={r.key} className="panel space-y-1 border-l-4 border-l-primary p-3 text-sm">
              <h3 className="font-semibold"><span className="mr-2 rounded border px-1.5 text-xs">{r.priority}</span>{r.issue}</h3>
              <ul className="list-disc pl-5 text-xs text-muted-foreground">{r.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
              <p><b>Impact:</b> {r.impact}</p><p><b>Action:</b> {r.action}</p>{r.improvement && <p><b>Expected:</b> {r.improvement}</p>}
              <p className="text-xs text-muted-foreground">{r.dataQuality} · {r.assumptions}</p>
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                {(["REVIEWED", "DISMISSED"] as const).map((s) => <button key={s} onClick={() => review(r.key, s)} className="rounded-md border px-2 py-1 text-xs hover:bg-muted">{s === "REVIEWED" ? "Mark reviewed" : "Dismiss"}</button>)}
                {reviews[r.key] && <span className="text-xs font-medium">Status in this browser: {reviews[r.key].toLowerCase()}</span>}
              </div>
            </article>
          ))}
          {!recs.length && <p className="panel p-4 text-sm">No recommendation is triggered in this period.</p>}
        </div>
      )}
      {sub === "reports" && <Report facts={facts} filter={filter} window={window} />}
    </Screen>
  );
}

function Report({ facts, filter, window }: { facts: Facts; filter: ReturnType<typeof filterFrom>["filter"]; window: ReturnType<typeof filterFrom>["window"] }) {
  const k = kpiValues(facts, filter);
  return (
    <Section title="Management report" actions={<button type="button" className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted print:hidden" onClick={() => window_print()}>Print or save as PDF</button>}>
      <div className="space-y-3 p-3">
        <p className="hidden border-b pb-2 text-sm font-semibold print:block">SOCKET-ROCKET WMS · Electrical Distribution Intelligence</p>
        <p className="text-xs text-muted-foreground">Period {isoDay(window.start)} to {isoDay(Math.max(window.start, window.end - 1))}. Synthetic history.</p>
        <DataTable search={false} head={["Measure", "Value", "Sample"]} rows={(Object.keys(k) as KpiKey[]).map((key) => [KPI_DICTIONARY.find((d) => d.key === key)?.name ?? key, k[key].value === null ? "Insufficient data" : `${fmt(k[key].value)} ${k[key].unit === "%" ? "%" : k[key].unit}`, k[key].sample])} />
        <p className="hidden border-t pt-2 text-xs print:block">Prepared with SOCKET-ROCKET Warehouse Management System. Demonstration data.</p>
      </div>
    </Section>
  );
}
const window_print = () => globalThis.window.print();
