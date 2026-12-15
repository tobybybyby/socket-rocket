import Link from "next/link";
import { AnalyticsForm } from "@/components/analytics/action-form";
import { DataNote, Denied, Screen } from "@/components/analytics/ui";
import { DataTable, type Cell } from "@/components/analytics/table";
import { Empty, Section } from "@/components/page-parts";
import { can } from "@/domain/rbac";
import { analyticsContext, seesPeople } from "@/server/analytics/context";
import { liveBoard } from "@/server/analytics/workforce";

export const metadata = { title: "Task assignment" };

export default async function Assignment({ searchParams }: PageProps<"/workforce/assignment">) {
  const { allowed, facts, db, now, user } = await analyticsContext(await searchParams, "workforce.view", "recorded");
  if (!allowed || !facts) return <Denied module="workforce" current="/workforce/assignment" />;
  const board = await liveBoard(db, facts, now);
  const named = seesPeople(user.role);
  const editable = can(user.role, "workforce.schedule");
  const stageOf = (type: string) => (type === "REPLENISHMENT" ? "replenishment" : type === "PUTAWAY" ? "putaway" : null);
  const eligible = (type: string) => {
    const stage = stageOf(type);
    return facts.employees.filter((e) => e.rostered && e.active && (!stage || e.primary === stage || e.secondary.includes(stage))).map((e) => ({ ...e, load: board.members.find((m) => m.code === e.code)?.remaining ?? 0 })).sort((a, b) => a.load - b.load || a.name.localeCompare(b.name));
  };
  return (
    <Screen module="workforce" current="/workforce/assignment" title="Task assignment" description="Give waiting work to someone qualified for it. Only people on the roster are offered, lightest open workload first.">
      <DataNote source="recorded" kinds={["recorded"]} />
      <Section title={`Unassigned tasks (${board.unassigned.length})`} actions={<Link href="/replenishment/tasks" className="text-xs text-primary hover:underline">Replenishment tasks</Link>}>
        {!board.unassigned.length ? <Empty>Every open task has someone assigned.</Empty> : (
          <ul className="divide-y">
            {board.unassigned.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span><b>Task {t.id}</b> · {t.type.toLowerCase()} · {t.skuCode ?? "–"} · {t.fromCode ?? "–"} → {t.toCode ?? "–"} · priority {t.priority}</span>
                {editable && named ? (
                  <AnalyticsForm action="assignTask">
                    <input type="hidden" name="taskId" value={t.id} />
                    <select name="userCode" required defaultValue="" aria-label={`Assign task ${t.id} to`} className="field">
                      <option value="" disabled>Choose a qualified person</option>
                      {eligible(t.type).map((e) => <option key={e.code} value={e.code}>{e.name} · {e.load} open</option>)}
                    </select>
                    <button className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">Assign</button>
                  </AnalyticsForm>
                ) : <span className="text-xs text-muted-foreground">Your role cannot assign tasks.</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Open workload by person">
        <DataTable head={["ID", "Name", "Status", "Current task", "Open", "Overdue", "Done today"]} rows={board.members.filter((m) => m.rostered || m.remaining).map((m): Cell[] => [m.code, named ? { text: m.name, href: `/workforce/people/${m.code}?data=recorded` } : "Restricted", m.status, m.task, m.remaining, m.overdue, m.done])} />
      </Section>
    </Screen>
  );
}
