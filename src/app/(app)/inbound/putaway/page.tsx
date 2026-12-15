import type { Metadata } from "next";
import Link from "next/link";
import { Grid, Stat, Stats, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, PageHeader, Section } from "@/components/page-parts";
import { duration, INBOUND, minutesBetween, refNo, TASK_STATE, type TaskState } from "@/domain/inbound";
import { appNow, getDb } from "@/server/db";
import { average, putawayTasks, type PutawayTask } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Put-away tasks" };

const COLUMNS: TaskState[] = ["OPEN", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "TRAVELLING", "AWAITING_CONFIRMATION", "EXCEPTION", "DONE"];

export default async function PutawayBoard({ searchParams }: PageProps<"/inbound/putaway">) {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const view = (await searchParams).view === "table" ? "table" : "board";
  const tasks = await putawayTasks(db);
  const open = tasks.filter((t) => t.status !== "DONE" && t.status !== "CANCELLED");
  const done = tasks.filter((t) => t.status === "DONE").sort((a, b) => b.completedAt!.getTime() - a.completedAt!.getTime());
  const cycle = average(tasks.map((t) => minutesBetween(t.startedAt, t.completedAt)));
  const wait = average(tasks.map((t) => minutesBetween(t.createdAt, t.acceptedAt)));
  const mine = open.filter((t) => t.assigneeId === user.id);
  const tab = (on: boolean) => `rounded-md border px-3 py-1.5 text-sm ${on ? "border-primary bg-primary text-primary-foreground" : "bg-card"}`;
  const waiting = (t: PutawayTask) => duration(minutesBetween(t.createdAt, t.acceptedAt ?? (t.status === "DONE" || t.status === "CANCELLED" ? null : now)));

  return (
    <div className="space-y-4">
      <PageHeader title="Put-away tasks" description="Stock becomes available only when the destination label is scanned and placement confirmed.">
        <Link href="/inbound/putaway" className={tab(view === "board")}>Board</Link>
        <Link href="/inbound/putaway?view=table" className={tab(view === "table")}>Table</Link>
      </PageHeader>
      <SubNav module="inbound" current="/inbound/putaway" />
      <Stats>
        <Stat label="Open tasks" value={open.length} unit="pallets" tone={open.length > 10 ? "warning" : "neutral"} />
        <Stat label="Blocked" value={tasks.filter((t) => t.status === "EXCEPTION").length} tone={tasks.some((t) => t.status === "EXCEPTION") ? "danger" : "success"} />
        <Stat label="Average wait to start" value={duration(wait.value)} note={`${wait.n} tasks`} />
        <Stat label="Average cycle" value={duration(cycle.value)} note={`Start to placed · ${cycle.n} tasks · planning ${INBOUND.putawayMinutes} min`} />
        <Stat label="Assigned to you" value={mine.length} note={mine[0] ? `Next ${refNo("PT", mine[0].id)}` : "None"} href={mine[0] ? `/inbound/task/${mine[0].id}` : undefined} tone="info" />
      </Stats>

      {view === "board" ? (
        <div className="grid grid-flow-col gap-3 overflow-x-auto pb-2" style={{ gridAutoColumns: "minmax(13.5rem, 1fr)" }}>
          {COLUMNS.map((status) => {
            const list = status === "DONE" ? done.slice(0, 6) : open.filter((t) => t.status === status);
            return (
              <section key={status} className="min-w-0 rounded-lg border bg-muted/40 p-2">
                <h2 className="mb-2 flex justify-between text-xs font-semibold">
                  <span>{TASK_STATE[status]}</span>
                  <span className="text-muted-foreground">{status === "DONE" ? done.length : list.length}</span>
                </h2>
                <ul className="space-y-2">
                  {list.slice(0, 12).map((t) => (
                    <li key={t.id}>
                      <Link href={`/inbound/task/${t.id}`} className={`panel block p-2 text-xs hover:bg-muted/50 ${status === "EXCEPTION" ? "border-tone-danger-fg" : ""}`}>
                        <span className="flex justify-between gap-1 font-semibold">
                          {refNo("PT", t.id)}
                          <span className="font-normal text-muted-foreground">P{t.priority}</span>
                        </span>
                        <span className="block truncate">
                          {t.lpnCode} · {t.skuCode}
                        </span>
                        <span className="block truncate text-muted-foreground">
                          {t.fromCode} → {t.toCode ?? "no position"}
                        </span>
                        <span className="block truncate text-muted-foreground">{t.assignee?.name ?? "Unassigned"}{t.equipmentCode ? ` · ${t.equipmentCode}` : ""}</span>
                        {t.exceptionNote && <span className="block text-tone-danger-fg">{t.exceptionNote}</span>}
                      </Link>
                    </li>
                  ))}
                  {list.length === 0 && <li className="py-3 text-center text-xs text-muted-foreground">None</li>}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        <Section title={`Tasks (${tasks.length})`}>
          <Grid
            head={["Task", "Status", "Priority", "Licence plate", "SKU", "Qty", "Source", "Destination", "Employee", "Equipment", "Estimated", "Actual", "Waiting", "Created", "Exception"]}
            empty="No put-away task yet."
            rows={[...open, ...done].map((t) => [
              <CodeLink key="t" href={`/inbound/task/${t.id}`}>{refNo("PT", t.id)}</CodeLink>,
              <Word key="s">{TASK_STATE[t.status as TaskState]}</Word>,
              t.priority,
              t.lpnCode,
              t.skuCode,
              t.quantity,
              t.fromCode,
              t.toCode ?? "–",
              t.assignee?.name ?? "–",
              t.equipmentCode ?? "–",
              `${INBOUND.putawayMinutes} min`,
              duration(minutesBetween(t.startedAt, t.completedAt)),
              waiting(t),
              when(t.createdAt),
              t.exceptionNote ?? "–",
            ])}
          />
        </Section>
      )}
    </div>
  );
}
