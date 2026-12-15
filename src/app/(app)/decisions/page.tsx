import Link from "next/link";
import { Chart } from "@/components/analytics/chart";
import { DataTable, type Cell } from "@/components/analytics/table";
import { DataNote, Denied, Filters, Heatmap, Pair, Screen } from "@/components/analytics/ui";
import { Empty, Section } from "@/components/page-parts";
import { STAGES, type Stage } from "@/domain/analytics/core";
import { bottlenecks, THRESHOLDS } from "@/domain/analytics/insights";
import { delayReasons, dueOrders, filterActivities, hourlyHeat, processStages, series } from "@/domain/analytics/metrics";
import { analyticsContext } from "@/server/analytics/context";

export const metadata = { title: "Bottleneck analysis" };

const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

export default async function Bottlenecks({ searchParams }: PageProps<"/decisions">) {
  const { allowed, facts, filter, window, source } = await analyticsContext(await searchParams, "analytics.view");
  if (!allowed || !facts) return <Denied module="decisions" current="/decisions" />;
  const list = bottlenecks(facts, filter);
  const stages = processStages(facts, filter);
  const late = dueOrders(facts, filter).filter((o) => !o.dispatchedAt || o.dispatchedAt > o.dueAt).sort((a, b) => a.dueAt - b.dueAt);
  const reasons = delayReasons(facts, filter);
  // A dependency is shown only when a recorded reason or event links the two ends.
  const activities = filterActivities(facts, filter);
  const refillWaits = activities.filter((a) => a.stage.startsWith("pick") && a.category === "wait-inventory").length;
  const equipmentWaits = activities.filter((a) => a.category === "wait-equipment").length;
  const shortageDays = facts.quality.filter((q) => q.kind === "shortage" && q.at >= filter.start && q.at < filter.end).length;
  const chain: [string, string, string][] = [
    ["Replenishment", "Pick-face shortage", shortageDays ? `${shortageDays} days with a recorded shortage` : "no recorded shortage"],
    ["Pick-face shortage", "Picking", refillWaits ? `${refillWaits} recorded picking waits for stock` : "no recorded wait"],
    ["Picking", "Packing", "process order only: no linked delay event"],
    ["Packing", "Dispatch", late.length ? `${late.length} late or unshipped orders; cause not linked` : "no late order"],
  ];
  return (
    <Screen module="decisions" current="/decisions" title="Bottleneck analysis" description="Stages ranked by waiting, blocked time and open work. A recorded reason is shown as confirmed; anything else is only possible.">
      <DataNote source={source} kinds={[source === "history" ? "synthetic" : "recorded", "calculated", "assumption"]} extra={`Score = 40 × waiting (full at ${THRESHOLDS.waitMinutes} min) + 35 × blocked share (full at ${THRESHOLDS.blockedShare * 100}%) + 25 × open tasks (full at 10).`} />
      <Filters source={source} window={window} department={filter.department} />
      <Section title={`Ranked constraints (${list.length})`}>
        {!list.length ? <Empty>No stage has waiting, blocked time or open work in this period.</Empty> : (
          <ol className="space-y-3">
            {list.map((b, i) => (
              <li key={b.stage} className="rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b>{i + 1}. {b.label} <span className="font-normal text-muted-foreground">score {b.score} of 100</span></b>
                  <span className="flex gap-3 text-xs">
                    <Link href={`/performance/flow?data=${source}&range=${window.key}&stage=${b.stage}`} className="text-primary hover:underline">Records</Link>
                    <Link href={`/map?zone=${b.zone}&layer=bottlenecks`} className="text-primary hover:underline">View in Digital Twin</Link>
                  </span>
                </div>
                <dl className="mt-1 grid grid-cols-2 gap-x-4 text-xs sm:grid-cols-4 lg:grid-cols-7">
                  {([["Workload", `${r1(b.workload)} ${b.unit}`], ["Output per elapsed h", r1(b.capacityPerHour) ?? "–"], ["Open tasks", b.wip], ["Change in open", `${b.queueGrowth >= 0 ? "+" : ""}${b.queueGrowth}`], ["Average wait", b.waitMin === null ? "–" : `${r1(b.waitMin)} min`], ["Blocked", `${r1(b.blockedHours)} h`], ["Orders exposed", b.affectedOrders]] as const).map(([a, v]) => <div key={a}><dt className="text-muted-foreground">{a}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}
                </dl>
                {b.confirmed.length > 0 && <p className="mt-1"><span className="rounded bg-tone-danger px-1.5 text-xs font-medium text-tone-danger-fg">Confirmed (recorded)</span> {b.confirmed.join(", ")}</p>}
                {b.possible.map((p) => <p key={p} className="mt-1"><span className="rounded bg-tone-warning px-1.5 text-xs font-medium text-tone-warning-fg">Possible</span> {p}</p>)}
                <p className="mt-1"><b>Action:</b> {b.action}</p>
              </li>
            ))}
          </ol>
        )}
      </Section>
      <Pair>
        <Section title="Demand against throughput" description="Orders due and dispatched"><Chart kind="line" unit="orders" summary="Orders due against dispatched" data={series(facts, filter)} series={[{ key: "planned", label: "Due", dashed: true, colour: "#475569" }, { key: "completed", label: "Dispatched" }]} /></Section>
        <Section title="Open work by stage" description="Tasks still in progress at the end of the period"><Chart kind="hbar" unit="tasks" summary="Open tasks by stage" data={stages.filter((s) => s.wip).map((s) => ({ label: s.label, open: s.wip }))} series={[{ key: "open", label: "Open" }]} /></Section>
        <Section title="Waiting by hour and department"><Heatmap {...hourlyHeat(facts, filter, ["wait-inventory", "wait-equipment", "downtime"])} unit="Minutes of recorded waiting or downtime" /></Section>
        <Section title="Delay reasons (Pareto)" description="Hours, and the cumulative share of all delay">
          <Chart kind="combo" summary="Delay reasons" x="reason" data={reasons} series={[{ key: "hours", label: "Hours" }, { key: "cumulative", label: "Cumulative %", type: "line", axis: "right", colour: "#b45309" }]} />
        </Section>
      </Pair>
      <Section title={`Affected orders (${late.length})`} description="Earliest missed deadline first">
        <DataTable head={["Order", "Due date", "Due time", "Lines", "State"]} empty="No order missed its due time." rows={late.map((o): Cell[] => [source === "recorded" ? { text: o.id, href: `/orders/${o.id}` } : o.id, o.day, new Date(o.dueAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }), o.lines, o.dispatchedAt ? "Dispatched late" : "Not dispatched"])} />
      </Section>
      <Section title="Dependencies" description="From replenishment to dispatch, with the evidence for each link">
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {chain.map(([from, to, evidence]) => <li key={from + to} className="rounded-md border p-2 text-sm"><b>{from} → {to}</b><span className="block text-xs text-muted-foreground">{evidence}</span></li>)}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{equipmentWaits} waits for equipment are recorded separately. Stages known here: {Object.keys(STAGES).filter((s) => stages.some((x) => x.stage === (s as Stage))).length}.</p>
      </Section>
    </Screen>
  );
}
