import { employees } from "@/server/analytics/facts";
import { inFleet } from "@/config/fleet";
import { ActionForm } from "@/components/inbound/forms";
import { I3Status } from "@/components/control/summaries";
import { STAFFING } from "@/domain/control";
import { Grid, hhmm, Stat, Stats } from "@/components/inbound/parts";
import { Badge } from "@/components/outbound/parts";
import { CodeLink, PageHeader, Section } from "@/components/page-parts";
import { appNow, getDb } from "@/server/db";
import { setting } from "@/server/outbound/core";
import { OPEN_TASK } from "@/server/outbound/replenishment";
import { bottleneck, resources, stageQueues } from "@/server/outbound/views";

export const metadata = { title: "Resource board" };

export default async function ResourceBoard() {
  const db = await getDb();
  const now = await appNow();
  const [people, equipment, tasks, queues, conveyor] = await Promise.all([
    resources(db),
    db.equipment.findMany({ where: inFleet, orderBy: { code: "asc" } }),
    db.task.findMany({ where: { status: { in: [...OPEN_TASK, "TRAVELLING"] } }, include: { assignee: true } }),
    stageQueues(db, now),
    setting(db, "conveyorState"),
  ]);
  const [staff, accounts, staffProfile] = await Promise.all([employees(db), db.user.count({ where: { active: true } }), setting(db, "staffProfile")]);
  const worst = bottleneck(queues);
  const groups = [...new Set(people.map((p) => p.group))].sort();
  const count = (status: string) => people.filter((p) => p.status === status).length;

  return (
    <>
      <PageHeader title="Operational resource board" description="Who is doing what now, which equipment is in use and where work is queuing. Locations are those of the current task; nobody is tracked." />
      <Stats>
        <Stat label="Working" value={count("Working")} />
        <Stat label="Assigned, not started" value={count("Assigned")} />
        <Stat label="Available" value={count("Available")} />
        <Stat label="On break" value={count("On break")} />
      </Stats>

      <I3Status db={db} />

      <Section title="Shift staffing" description="User accounts are not the same as people on shift. Direct staff: 14 on a standard day, 18 in the fourth quarter. Managers and support staff are counted separately.">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>{staff.filter((p) => p.rostered).length} direct staff rostered · {staff.filter((p) => p.active && !p.rostered).length} station-support or unrostered direct accounts · {accounts} active accounts</span>
          <ActionForm op="c.staffing" label="Apply roster">
            <select name="profile" aria-label="Staffing profile" defaultValue={staffProfile ?? "STANDARD"} className="field">
              <option value="STANDARD">Standard day, {STAFFING.STANDARD}</option>
              <option value="Q4">Q4 peak, {STAFFING.Q4}</option>
            </select>
          </ActionForm>
        </div>
      </Section>

      <Section title="Stage queues" description="Waiting time runs from the moment the order reached the stage.">
        <Grid
          head={["Stage", "Orders in queue", "Average wait", "Longest wait", "Past due"]}
          empty=""
          rows={queues.map((q) => [
            <CodeLink key="l" href={q.href}>{q.label}</CodeLink>,
            q.waiting,
            q.averageMinutes === null ? "–" : `${q.averageMinutes} min`,
            q.longestMinutes === null ? "–" : `${q.longestMinutes} min`,
            q.overdue ? <Badge key="o" tone="danger">{String(q.overdue)}</Badge> : 0,
          ])}
        />
        {worst && (
          <p className="mt-3 rounded-md bg-tone-warning px-3 py-2 text-sm text-tone-warning-fg">
            Look at <b>{worst.label}</b> first: {worst.waiting} orders, average wait {worst.averageMinutes ?? 0} min, {worst.overdue} past due. {count("Available")} people are free. Nothing is reassigned automatically.
          </p>
        )}
      </Section>

      <div className="grid gap-4 xl:grid-cols-2">
        {groups.map((g) => (
          <Section key={g} title={`${g} (${people.filter((p) => p.group === g).length})`}>
            <Grid
              head={["ID", "Name", "Task", "Since", "Elapsed", "State", "Then"]}
              empty=""
              rows={people.filter((p) => p.group === g).map((p) => [
                p.code,
                p.name,
                p.task ? <CodeLink key="t" href={p.href}>{p.task}</CodeLink> : "–",
                hhmm(p.since),
                p.since ? `${Math.max(0, Math.round((now.getTime() - p.since.getTime()) / 60_000))} min` : "–",
                <Badge key="s" tone={p.status === "Working" ? "info" : p.status === "Assigned" ? "warning" : p.status === "On break" ? "neutral" : "success"}>{p.status}</Badge>,
                p.upcoming ? `${p.upcoming} tasks` : "–",
              ])}
            />
          </Section>
        ))}
      </div>

      <Section title="Equipment" description="Devices marked simulated have no hardware behind them.">
        <Grid
          head={["Code", "Type", "State", "In use by"]}
          empty="No equipment."
          rows={equipment.map((e) => {
            const task = tasks.find((t) => t.equipmentCode === e.code);
            const down = e.code === "CONV-01" && conveyor === "FAULT";
            return [e.code, e.type, down ? <Badge key="d" tone="danger">Fault</Badge> : task ? <Badge key="u" tone="info">In use</Badge> : e.status, task ? `${task.assignee?.name ?? "Unassigned"}, task ${task.id}` : "–"];
          })}
        />
        <p className="mt-2 text-xs text-muted-foreground">No RF scanner count is recorded: the sources disagree (12 or 20).</p>
      </Section>
    </>
  );
}
