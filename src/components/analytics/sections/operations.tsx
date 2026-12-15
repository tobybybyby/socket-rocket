/** Inbound, outbound and material flow. */
import Link from "next/link";
import { Chart } from "@/components/analytics/chart";
import { DataTable, type Cell } from "@/components/analytics/table";
import { fmt, Heatmap, InfoLink, Kpi, KpiGrid, Pair } from "@/components/analytics/ui";
import { Empty, Section } from "@/components/page-parts";
import { departmentOf, HOUR, mean, percentile, STAGE_ZONE, STAGES, type Activity, type Stage } from "@/domain/analytics/core";
import { buckets, delayReasons, departmentProductivity, dueOrders, filterActivities, hourlyHeat, kpiValues, longestWaits, processStages, series } from "@/domain/analytics/metrics";
import { ACCESS_NOTE } from "@/domain/access";
import { hourOf } from "@/domain/period";
import { PICK_RATE } from "@/domain/outbound";
import type { analyticsContext } from "@/server/analytics/context";

export type SectionProps = { ctx: Awaited<ReturnType<typeof analyticsContext>> & { facts: NonNullable<Awaited<ReturnType<typeof analyticsContext>>["facts"]> }; stage?: string };

const r1 = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);

/** Hours in which at least one of the intervals was running: the dock is counted once per vehicle. */
function activeHours(list: Activity[], now: number) {
  const spans = list.map((a) => [a.start, a.end ?? now]).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let from = 0;
  let to = 0;
  for (const [s, e] of spans) {
    if (s > to) {
      total += to - from;
      from = s;
      to = e;
    } else to = Math.max(to, e);
  }
  return (total + to - from) / HOUR;
}

export async function Inbound({ ctx }: SectionProps) {
  const { facts, filter, source, db, window } = ctx;
  const f = { ...filter, department: "Inbound" };
  const unload = filterActivities(facts, { ...f, stage: "unloading" }).filter((a) => a.outcome === "Done");
  const docks = new Map<string, Activity[]>();
  for (const a of unload) (docks.get(`${a.day}|${a.ref}`) ?? docks.set(`${a.day}|${a.ref}`, []).get(`${a.day}|${a.ref}`)!).push(a);
  const hours = [...docks.values()].reduce((n, list) => n + activeHours(list, facts.now), 0);
  const pallets = unload.reduce((n, a) => n + a.quantity, 0);
  const stages = processStages(facts, f);
  const visits = source === "recorded" ? await db.vehicleVisit.findMany({ where: { gateInAt: { gte: new Date(window.start), lt: new Date(window.end) } } }) : [];
  const minutes = (from: keyof (typeof visits)[number], to: keyof (typeof visits)[number]) => {
    const list = visits.flatMap((v) => (v[from] && v[to] ? [(+(v[to] as Date) - +(v[from] as Date)) / 60_000] : []));
    return [r1(mean(list)), r1(percentile(list, 90)), list.length] as const;
  };
  return (
    <>
      <KpiGrid>
        <Figure label="Pallets per active dock hour" value={hours ? fmt(pallets / hours) : "–"} note={`Benchmark 18 with a two-person crew · ${docks.size} unloadings`} kpi="throughput" />
        <Figure label="Pallets unloaded" value={fmt(pallets, 0)} note="shared between the crew, counted once" />
        <Figure label="Inspection, average" value={fmt(stages.find((s) => s.stage === "qc")?.avg)} note="minutes per pallet · benchmark about 2" />
        <Figure label="Put-away, average" value={fmt(stages.find((s) => s.stage === "putaway")?.avg)} note="minutes per pallet · benchmark about 2.9" />
      </KpiGrid>
      <Pair>
        <Section title="Pallets received"><Chart kind="bar" unit="pallets" summary="Inbound pallets" data={series(facts, f).map((d) => ({ label: d.label, inbound: d.inbound }))} series={[{ key: "inbound", label: "Pallets" }]} /></Section>
        <Section title="Stage time and wait" description="Average minutes; waiting is queue entry to start"><Chart kind="stacked" unit="min" summary="Inbound processing and waiting" data={stages.map((s) => ({ label: s.label, wait: r1(s.wait), avg: r1(s.avg) }))} series={[{ key: "wait", label: "Waiting", colour: "#b45309" }, { key: "avg", label: "Processing" }]} /></Section>
      </Pair>
      <Section title="Vehicle and dock times" description="From gate records">
        {source !== "recorded" ? <Empty>The synthetic history has no vehicle records. Choose “Application records” for gate and dock times.</Empty> : !visits.length ? <Empty>No vehicle entered the gate in this period.</Empty> : (
          <DataTable search={false} head={["Interval", "Average min", "P90 min", "Vehicles"]} rows={([["Gate to dock assigned", "gateInAt", "dockAssignedAt"], ["Dock assigned to docked", "dockAssignedAt", "dockedAt"], ["Docked to unloading", "dockedAt", "unloadStartedAt"], ["Unloading", "unloadStartedAt", "unloadEndedAt"], ["Unloading to documents", "unloadEndedAt", "documentedAt"], ["Gate to departure", "gateInAt", "departedAt"]] as const).map(([label, a, b]): Cell[] => [label, ...minutes(a, b)])} />
        )}
      </Section>
    </>
  );
}

function Figure({ label, value, note, kpi }: { label: string; value: string; note: string; kpi?: string }) {
  return (
    <div className="panel min-w-0 border-l-4 border-l-primary px-3 py-2">
      <span className="flex justify-between text-xs font-medium text-muted-foreground">{label}{kpi && <InfoLink kpi={kpi} />}</span>
      <b className="block text-2xl tabular-nums">{value}</b>
      <span className="text-xs text-muted-foreground">{note}</span>
    </div>
  );
}

export function Outbound({ ctx }: SectionProps) {
  const { facts, filter, previous, source } = ctx;
  const now = kpiValues(facts, filter);
  const before = kpiValues(facts, previous);
  const due = dueOrders(facts, filter);
  const step = (from: "orderedAt" | "pickedAt" | "packedAt" | "stagedAt", to: "pickedAt" | "packedAt" | "stagedAt" | "dispatchedAt") => {
    const list = due.flatMap((o) => (o[from] !== undefined && o[to] !== undefined ? [(o[to]! - o[from]!) / HOUR] : []));
    return [r1(mean(list)), r1(percentile(list, 50)), r1(percentile(list, 90)), list.length] as const;
  };
  const picking = departmentProductivity(facts, filter).filter((p) => p.department === "Picking");
  const standard: Record<string, number> = { "pick-carton": PICK_RATE.CARTON, "pick-flow": PICK_RATE.UNIT, "pick-wire": PICK_RATE.COIL };
  const late = due.filter((o) => !o.dispatchedAt || o.dispatchedAt > o.dueAt);
  return (
    <>
      <KpiGrid>
        <Kpi kpi="fill" current={now.fill} previous={before.fill} href="#late" source={source} />
        <Kpi kpi="otif" current={now.otif} previous={before.otif} href="#late" source={source} />
        <Kpi kpi="cycle" current={now.cycle} previous={before.cycle} href="#stages" source={source} />
        <Kpi kpi="throughput" current={now.throughput} previous={before.throughput} href="#late" source={source} />
      </KpiGrid>
      <Pair>
        <Section title="Due and completed orders"><Chart kind="combo" unit="orders" summary="Due against completed orders" data={series(facts, filter)} series={[{ key: "completed", label: "Completed" }, { key: "planned", label: "Due", type: "line", dashed: true, colour: "#475569" }]} /></Section>
        <Section title="Picking lines per labour hour" description="Against the documented rate of each method">
          <Chart kind="bar" unit="lines/h" summary="Pick rate by method against standard" data={picking.map((p) => ({ label: p.label, actual: r1(p.perHour), standard: standard[p.stage] }))} series={[{ key: "actual", label: "Actual" }, { key: "standard", label: "Documented rate", colour: "#94a3b8" }]} />
        </Section>
      </Pair>
      <div id="stages">
        <Section title="Order stage durations" description="Hours between order milestones; missing timestamps are left out, not counted as zero">
          <DataTable search={false} head={["Stage", "Average h", "Median h", "P90 h", "Orders"]} rows={([["Ordered to picked", "orderedAt", "pickedAt"], ["Picked to packed", "pickedAt", "packedAt"], ["Packed to staged", "packedAt", "stagedAt"], ["Staged to dispatched", "stagedAt", "dispatchedAt"]] as const).map(([label, a, b]): Cell[] => [label, ...step(a, b)])} />
        </Section>
      </div>
      <div id="late">
        <Section title={`Late or unshipped orders (${late.length})`}>
          <DataTable head={["Order", "Due date", "Lines", "Dispatched", "Complete"]} empty="Every order due in this period left on time." rows={late.map((o): Cell[] => [source === "recorded" ? { text: o.id, href: `/orders/${o.id}` } : o.id, o.day, o.lines, o.dispatchedAt ? `${r1((o.dispatchedAt - o.dueAt) / HOUR)} h late` : "Not yet", o.inFull ? "Yes" : "No"])} />
        </Section>
      </div>
    </>
  );
}

export function Flow({ ctx, stage }: SectionProps) {
  const { facts, filter, source, window } = ctx;
  const stages = processStages(facts, filter);
  const chosen = stage && stage in STAGES ? (stage as Stage) : undefined;
  const f = { ...filter, stage: chosen };
  const href = (s?: string) => `/performance/flow?data=${source}&range=${window.key}${s ? `&stage=${s}` : ""}`;
  const order = Object.keys(STAGES).filter((s) => stages.some((x) => x.stage === s));
  const done = filterActivities(facts, f).filter((a) => a.category === "direct" && a.outcome === "Done" && a.end !== null);
  const cycles = done.flatMap((a) => (a.queuedAt !== undefined ? [(a.end! - a.queuedAt) / 60_000] : []));
  const bands = [5, 15, 30, 60, 120, 240, Infinity];
  const distribution = bands.map((b, i) => ({ label: b === Infinity ? "over 240" : `≤ ${b}`, tasks: cycles.filter((c) => c <= b && c > (bands[i - 1] ?? -1)).length }));
  // Work in progress: minutes queued or in process in each hour of the day, per operating day.
  const open = new Array<number>(12).fill(0);
  const days = new Set<string>();
  for (const a of filterActivities(facts, f)) {
    if (a.category !== "direct") continue;
    days.add(a.day);
    for (let t = a.queuedAt ?? a.start; t < (a.end ?? facts.now); ) {
      const next = Math.min(a.end ?? facts.now, (Math.floor(t / HOUR) + 1) * HOUR);
      const i = hourOf(t) - 6;
      if (i >= 0 && i < 12) open[i] += (next - t) / HOUR;
      t = next;
    }
  }
  const wip = open.map((v, i) => ({ label: `${String(i + 6).padStart(2, "0")}h`, tasks: days.size ? r1(v / days.size) : null }));
  const heat = hourlyHeat(facts, f, ["direct"]);
  return (
    <>
      <Section title="Process flow" description="Select a stage to filter the charts below. Stages without records in the period are not shown." actions={chosen ? <Link href={href()} className="text-xs text-primary hover:underline">All stages</Link> : undefined}>
        {!order.length ? <Empty>No stage has records in this period.</Empty> : (
          <ol className="flex flex-wrap items-stretch gap-1">
            {order.map((s, i) => {
              const x = stages.find((y) => y.stage === s)!;
              return (
                <li key={s} className="flex items-center gap-1">
                  <Link href={href(s)} aria-current={chosen === s ? "true" : undefined} className={`grid min-w-32 rounded-md border px-2 py-1 text-xs hover:bg-muted ${chosen === s ? "border-primary ring-2 ring-primary/40" : ""}`}>
                    <b>{x.label}</b>
                    <span className="text-muted-foreground">{x.tasks} done · {x.wip} in progress · {x.queue} queued</span>
                    <span className="text-muted-foreground">wait {fmt(x.wait, 0)} · work {fmt(x.avg, 0)} min</span>
                  </Link>
                  {i < order.length - 1 && <span aria-hidden className="text-muted-foreground">→</span>}
                </li>
              );
            })}
          </ol>
        )}
        <p className="mt-2 text-xs text-muted-foreground">Arrows show the warehouse process order, not a recorded link between these tasks. Stages running in parallel are not added together.</p>
      </Section>
      <Section title="Stage measures" description="Minutes. Against benchmark: output per hour above (+) or below (−) the documented standard." actions={<InfoLink kpi="stageProcessing" />}>
        <DataTable search={false} head={["Stage", "Department", "Done", "Unit", "Quantity", "In progress", "Queue", "Avg", "Median", "P90", "P95", "Avg wait", "Recorded travel", "Cycle", "Units per elapsed h", "Vs benchmark %"]} empty="No records in this period."
          rows={stages.filter((s) => !chosen || s.stage === chosen).map((s): Cell[] => [{ text: s.label, href: href(s.stage) }, departmentOf(s.stage), s.tasks, s.unit || null, r1(s.quantity), s.wip, s.queue, r1(s.avg), r1(s.median), r1(s.p90), r1(s.p95), r1(s.wait), r1(s.travel), r1(s.cycle), r1(s.throughput), r1(s.benchmark)])} />
        <p className="text-xs text-muted-foreground">No travel speed or distance is reported: routes are estimated, not surveyed. {ACCESS_NOTE}</p>
      </Section>
      <Pair>
        <Section title="Stage duration comparison" description="Minutes per task"><Chart kind="bar" unit="min" summary="Median and 90th percentile processing time" data={stages.map((s) => ({ label: s.label, median: r1(s.median), p90: r1(s.p90) }))} series={[{ key: "median", label: "Median" }, { key: "p90", label: "90th percentile", colour: "#94a3b8" }]} links={stages.map((s) => href(s.stage))} /></Section>
        <Section title="Processing against waiting" description="Average minutes per task"><Chart kind="stacked" unit="min" summary="Waiting and processing by stage" data={stages.map((s) => ({ label: s.label, wait: r1(s.wait), avg: r1(s.avg) }))} series={[{ key: "wait", label: "Waiting", colour: "#b45309" }, { key: "avg", label: "Processing" }]} links={stages.map((s) => href(s.stage))} /></Section>
        <Section title="Work in progress by hour" description="Average tasks waiting or being worked"><Chart kind="area" unit="tasks" summary="Hourly work in progress" data={wip} series={[{ key: "tasks", label: "In progress" }]} /></Section>
        <Section title="Cycle time distribution" description="Queue entry to completion, minutes"><Chart kind="bar" unit="tasks" summary="Cycle time distribution" data={distribution} series={[{ key: "tasks", label: "Tasks" }]} /></Section>
        <Section title="Throughput by hour" description="Where the work falls in the day"><Heatmap {...heat} unit="Minutes of direct processing" /></Section>
        <Section title="Delay reasons" description="Hours, with cumulative share"><DataTable search={false} head={["Reason", "Hours", "Cumulative %"]} empty="No delay with a recorded reason." rows={delayReasons(facts, f).map((d): Cell[] => [d.reason, d.hours, d.cumulative])} /></Section>
      </Pair>
      <Section title="Longest waits" description="For investigation">
        <DataTable head={["Reference", "Date", "Stage", "Zone", "Waited min", "Outcome"]} empty="No task with a queue time." rows={longestWaits(facts, f, 40).map((w): Cell[] => [w.ref, w.day, w.stage, STAGE_ZONE[(Object.keys(STAGES) as Stage[]).find((s) => STAGES[s] === w.stage)!], w.waitedMin, w.outcome])} />
        <p className="text-xs text-muted-foreground">{buckets(f).length} time buckets in view. {source === "recorded" ? "Open the task screens of the module to see the source records." : "Synthetic records can be read here and on employee profiles; they are not in the database."}</p>
      </Section>
    </>
  );
}
