import { ActionDialog, ActionForm, ScanField } from "@/components/inbound/forms";
import { when } from "@/components/inbound/parts";
import { Badge, Field, ModuleHeader } from "@/components/outbound/parts";
import { Empty } from "@/components/page-parts";
import { getDb } from "@/server/db";
import { detailOf, OPEN_TASK } from "@/server/outbound/replenishment";

export const metadata = { title: "Replenishment tasks" };

const STEPS = ["Requested", "Accepted", "Pallet at drop-off", "Lanes loaded", "Done"];
const STEP_OF: Record<string, number> = { OPEN: 1, ASSIGNED: 1, ACCEPTED: 2, IN_PROGRESS: 3, AWAITING_CONFIRMATION: 4, DONE: 5 };

export default async function ReplenishmentTasks(props: PageProps<"/replenishment/tasks">) {
  const { view, task } = (await props.searchParams) as { view?: string; task?: string };
  const db = await getDb();
  const history = view === "history";
  const tasks = await db.task.findMany({
    where: {
      type: "REPLENISHMENT",
      ...(task ? { id: Number(task) || 0 } : history ? { status: { in: ["DONE", "CANCELLED"] } } : { status: { in: [...OPEN_TASK] }, ...(view === "emergency" ? { subtype: "EMERGENCY" } : {}) }),
    },
    orderBy: history ? [{ completedAt: "desc" }] : [{ priority: "desc" }, { id: "asc" }],
    include: { assignee: true },
    take: 60,
  });
  const current = view === "emergency" ? "/replenishment/tasks?view=emergency" : history ? "/replenishment/tasks?view=history" : "/replenishment/tasks";

  return (
    <>
      <ModuleHeader module="replenishment" current={current} title={history ? "Replenishment history" : view === "emergency" ? "Emergency replenishment" : "Replenishment tasks"} description="Each physical step is confirmed with the pallet label. A partial pallet goes back to reserve." />
      {tasks.length === 0 && <Empty>No tasks here.</Empty>}
      <ul className="grid gap-3 xl:grid-cols-2">
        {tasks.map((t) => {
          const d = detailOf(t);
          const step = STEP_OF[t.status] ?? 0;
          const next =
            t.status === "OPEN" || t.status === "ASSIGNED" ? "Accept the task" : t.status === "ACCEPTED" ? `Retrieve ${t.lpnCode} from ${t.fromCode} to ${d.dropCode}` : t.status === "IN_PROGRESS" ? `Load ${d.lanes.map((l) => l.code).join(", ")} from behind` : t.status === "AWAITING_CONFIRMATION" ? `Return ${t.lpnCode} to ${d.homeCode}` : "";
          return (
            <li key={t.id} className="panel space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  RT-{t.id} · {t.skuCode} · {t.subtype === "LANE" ? "Carton flow" : t.subtype === "FACE" ? "Full pallet to pick face" : "Emergency"}
                </h2>
                <Badge tone={t.priority >= 60 ? "danger" : "info"}>{`Priority ${t.priority}`}</Badge>
              </div>
              <ol className="flex gap-1" aria-label="Progress">
                {STEPS.map((s, i) => (
                  <li key={s} className={`flex-1 rounded px-1 py-1 text-center text-[11px] ${i < step ? "bg-tone-success text-tone-success-fg" : "bg-muted text-muted-foreground"}`}>{s}</li>
                ))}
              </ol>
              <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-muted-foreground">Source pallet</dt><dd className="font-mono">{t.lpnCode}</dd></div>
                <div><dt className="text-xs text-muted-foreground">From</dt><dd>{t.fromCode}</dd></div>
                <div><dt className="text-xs text-muted-foreground">To</dt><dd>{d.lanes.map((l) => `${l.code} (${l.units})`).join(", ")}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Requested</dt><dd>{when(t.createdAt)}</dd></div>
              </dl>
              <p className="text-xs text-muted-foreground">Why: {d.rationale}. {t.assignee ? `${t.assignee.name}, ${t.equipmentCode}.` : ""}</p>
              {next && (
                <div className="flex flex-wrap items-end justify-between gap-2 border-t pt-3">
                  <p className="text-sm font-medium">Next: {next}</p>
                  <div className="flex gap-2">
                    {step === 1 ? (
                      <ActionForm op="o.replenStep" data={{ id: t.id }} label="Accept" size="lg" />
                    ) : (
                      <ActionDialog op="o.replenStep" data={{ id: t.id }} label={step === 2 ? "Confirm retrieval" : step === 3 ? "Confirm lanes loaded" : "Confirm return"} variant="default" size="lg" description={next}>
                        <ScanField label="Scan the pallet label" expected={t.lpnCode} />
                      </ActionDialog>
                    )}
                    {step <= 2 && (
                      <ActionDialog op="o.replenCancel" data={{ id: t.id }} label="Cancel">
                        <Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field>
                      </ActionDialog>
                    )}
                  </div>
                </div>
              )}
              {t.status === "DONE" && <p className="text-xs">Completed {when(t.completedAt)}.</p>}
              {t.status === "CANCELLED" && <p className="text-xs">Cancelled: {t.exceptionNote}</p>}
            </li>
          );
        })}
      </ul>
    </>
  );
}
