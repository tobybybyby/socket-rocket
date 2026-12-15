import Link from "next/link";
import { AnalyticsForm } from "@/components/analytics/action-form";
import { Gantt, type GanttRow } from "@/components/analytics/gantt";
import { DataTable, type Cell } from "@/components/analytics/table";
import { DataNote, Denied, Pair, Screen } from "@/components/analytics/ui";
import { Section } from "@/components/page-parts";
import { STAGES, type Stage } from "@/domain/analytics/core";
import { SCHEDULE_BLOCKS, STAFFING } from "@/domain/control";
import { DAY_MS, dayStart, isoDay } from "@/domain/period";
import { can } from "@/domain/rbac";
import { analyticsContext, one, seesPeople } from "@/server/analytics/context";
import { requiredPickers } from "@/server/analytics/service";
import { dayPlan, hhmm, planConflicts } from "@/server/analytics/workforce";

export const metadata = { title: "Shift planning" };

export default async function Planning({ searchParams }: PageProps<"/workforce/planning">) {
  const q = await searchParams;
  const { allowed, facts, db, now, user } = await analyticsContext(q, "workforce.view", "recorded");
  if (!allowed || !facts) return <Denied module="workforce" current="/workforce/planning" />;
  const asked = one(q, "day");
  const day = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : isoDay(now.getTime());
  const named = seesPeople(user.role);
  const { blocks, edited } = await dayPlan(db, facts.employees, day);
  const need = requiredPickers();
  const conflicts = planConflicts(blocks, facts.employees, need);
  const nameOf = (code: string) => (named ? facts.employees.find((e) => e.code === code)?.name ?? code : code);
  const label = (s: string) => (s === "break" ? "Break" : STAGES[s as Stage]);
  const rostered = facts.employees.filter((e) => e.rostered);
  const rows: GanttRow[] = rostered.map((e) => ({
    user: e.code, name: named ? e.name : e.code, conflicts: conflicts.filter((c) => c.user === e.code).map((c) => c.detail),
    blocks: blocks.map((b, index) => ({ ...b, index })).filter((b) => b.user === e.code).map((b) => ({ index: b.index, label: label(b.stage), startMin: b.startMin, endMin: b.endMin, rest: b.stage === "break", equipment: b.equipment })),
  }));
  const start = dayStart(Date.parse(`${day}T12:00:00+07:00`));
  const week = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
    const d = isoDay(start - ((new Date(start + 7 * 3600_000).getUTCDay() + 6) % 7) * DAY_MS + i * DAY_MS);
    return { day: d, ...(await dayPlan(db, facts.employees, d)) };
  }));
  const zones = [...new Set(blocks.filter((b) => b.stage !== "break").map((b) => label(b.stage)))].sort();
  const relief = rostered.filter((e) => e.role === "PICKER" && e.equipment.includes("Reach truck"));
  return (
    <Screen module="workforce" current="/workforce/planning" title="Shift planning" description="One 07:00–16:00 day shift. Cut-off 15:00 the day before; wave 1 picks 07:00–09:00 and loads 09:00–11:30; wave 2 picks 09:30–13:00 and loads 13:30–16:00.">
      <DataNote source="recorded" kinds={["assumption", "benchmark", "calculated"]} extra="This is a plan, not attendance: no clock-in is recorded. Changing it does not move stock or start a task." />
      <form className="panel flex flex-wrap items-end gap-2 p-3">
        <label className="grid gap-1 text-xs text-muted-foreground">Day<input type="date" name="day" defaultValue={day} className="field text-foreground" /></label>
        <button className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">Show</button>
        <Link href="/workforce/requirements" className="rounded-md border px-3 py-1.5 text-sm">Test an absence scenario</Link>
        <span className="ml-auto text-xs text-muted-foreground">{edited ? "Edited plan for this day" : "Standard plan"} · rostered {rostered.length} of {STAFFING.STANDARD} standard / {STAFFING.Q4} Q4</span>
      </form>
      <Section title="Problems in this plan" description={conflicts.length ? `${conflicts.length} to check` : undefined}>
        {conflicts.length ? <ul className="space-y-1 text-sm">{conflicts.map((c, i) => <li key={i}><span className="mr-2 rounded bg-tone-warning px-1.5 text-xs font-medium text-tone-warning-fg">▲ {c.kind}</span>{c.user === "–" ? "" : `${nameOf(c.user)}: `}{c.detail}</li>)}</ul> : <p className="text-sm">No overlap, qualification, equipment, break, workload or staffing problem found.</p>}
      </Section>
      <Section title={`Daily timeline, ${day}`} actions={can(user.role, "workforce.schedule") && edited ? <AnalyticsForm action="resetPlan"><input type="hidden" name="day" value={day} /><button className="rounded-md border px-2 py-1 text-xs">Restore the standard plan</button></AnalyticsForm> : undefined}>
        <Gantt day={day} rows={rows} editable={can(user.role, "workforce.schedule")} />
      </Section>
      <Pair>
        <Section title="Week at a glance" description="People planned on each activity">
          <DataTable search={false} head={["Activity", ...week.map((w) => w.day.slice(5))]} rows={zones.map((z): Cell[] => [z, ...week.map((w) => new Set(w.blocks.filter((b) => label(b.stage) === z).map((b) => b.user)).size)])} />
        </Section>
        <Section title="Zone assignment and breaks">
          <DataTable head={["Person", "Assignments", "Break"]} rows={rostered.map((e): Cell[] => [nameOf(e.code), blocks.filter((b) => b.user === e.code && b.stage !== "break").map((b) => `${label(b.stage)} ${hhmm(b.startMin)}`).join(", "), blocks.filter((b) => b.user === e.code && b.stage === "break").map((b) => `${hhmm(b.startMin)}–${hhmm(b.endMin)}`).join(", ") || "None"])} />
        </Section>
        <Section title="Cross-trained employees and relief" description={`Relief forklift driver inside the headcount: ${relief.map((e) => nameOf(e.code)).join(", ") || "none in the active roster"}. They are counted once, as a picker.`}>
          <DataTable head={["Person", "Primary", "Can also do"]} rows={rostered.filter((e) => e.secondary.length).map((e): Cell[] => [nameOf(e.code), STAGES[e.primary], e.secondary.map((s) => STAGES[s]).join(", ")])} />
        </Section>
        <Section title="Availability and documented work windows">
          <DataTable search={false} head={["Window", "From", "To", "What happens"]} rows={SCHEDULE_BLOCKS.map((b): Cell[] => [b.code, b.startTime, b.endTime, b.label])} />
          <p className="text-xs text-muted-foreground">Available hours per person: 07:00–16:00 less the planned break. Anything outside it is shown above as overtime. Administrative and support accounts are planned separately and are not in the {rostered.length}.</p>
        </Section>
      </Pair>
    </Screen>
  );
}
