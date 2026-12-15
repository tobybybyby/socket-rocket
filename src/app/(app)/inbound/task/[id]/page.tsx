import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionDialog, ActionForm, ScanField } from "@/components/inbound/forms";
import { Reason } from "@/components/inbound/visit";
import { Grid, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { ACTIVE_TASKS, duration, INBOUND, minutesBetween, refNo, TASK_STATE, type TaskState } from "@/domain/inbound";
import { words } from "@/domain/labels";
import { can } from "@/domain/rbac";
import { maxLevelFor } from "@/domain/putaway";
import { appNow, getDb } from "@/server/db";
import { loadPositions, recommendationsFor } from "@/server/inbound/putaway";
import { auditFor } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Put-away task" };

const STEPS = ["Accept", "Scan pallet", "Pick up", "Travel and scan location", "Confirm placement"];
const STEP_OF: Partial<Record<TaskState, number>> = { ASSIGNED: 0, ACCEPTED: 1, IN_PROGRESS: 2, TRAVELLING: 3, AWAITING_CONFIRMATION: 4, DONE: 5 };

export default async function TaskPage({ params }: PageProps<"/inbound/task/[id]">) {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const id = Number((await params).id);
  const task = Number.isInteger(id) ? await db.task.findFirst({ where: { id, type: "PUTAWAY" }, include: { assignee: true } }) : null;
  if (!task) notFound();
  const status = task.status as TaskState;
  const finished = status === "DONE" || status === "CANCELLED";
  const [rec, operators, trucks, positions, trail, others] = await Promise.all([
    finished ? null : recommendationsFor(db, task.lpnCode!, task.toCode),
    db.user.findMany({ where: { role: "FORKLIFT_OPERATOR", active: true }, orderBy: { code: "asc" } }),
    db.equipment.findMany({ where: { type: "Reach truck" }, orderBy: { code: "asc" } }),
    loadPositions(db),
    auditFor(db, "Task", refNo("PT", task.id)),
    db.task.findMany({ where: { type: "PUTAWAY", status: "OPEN", id: { not: task.id } }, orderBy: [{ priority: "asc" }, { id: "asc" }], take: 1 }),
  ]);
  const canPut = can(user.role, "inventory.putaway");
  const supervise = can(user.role, "inbound.supervise");
  const mine = canPut && (task.assigneeId === user.id || supervise);
  const data = { id: task.id };
  const step = STEP_OF[status];
  const target = positions.find((p) => p.code === task.toCode);
  const face = target ? positions.filter((p) => p.rackRow === target.rackRow && p.bay === target.bay) : [];
  const maxLevel = rec?.pallet ? maxLevelFor(rec.pallet.profile) : 5;

  return (
    <div className="space-y-4">
      <PageHeader title={`${refNo("PT", task.id)} · ${task.lpnCode}`} description={`${task.quantity} of ${task.skuCode} from ${task.fromCode} to ${task.toCode ?? "no eligible position"}`}>
        <Word>{TASK_STATE[status]}</Word>
      </PageHeader>
      <SubNav module="inbound" current="/inbound/putaway" />

      {step !== undefined && (
        <ol className="grid grid-cols-5 gap-1 text-center text-[11px]" aria-label="Task progress">
          {STEPS.map((label, i) => (
            <li key={label} aria-current={i === step ? "step" : undefined} className={`rounded-md border px-1 py-1.5 ${i < step ? "border-tone-success-fg bg-tone-success" : i === step ? "border-primary bg-tone-info font-semibold" : "text-muted-foreground"}`}>
              {label}
            </li>
          ))}
        </ol>
      )}

      <Section title="Next action">
        <div className="max-w-md space-y-3">
          {task.pausedAt && <p className="rounded-md bg-tone-warning px-3 py-2 text-sm text-tone-warning-fg">Paused since {when(task.pausedAt)}.</p>}
          {status === "OPEN" && canPut && (
            <ActionForm op="assignTask" data={data} label={supervise ? "Assign" : "Take this task"} size="lg">
              {supervise && (
                <>
                  <label className="grid gap-1 text-sm">
                    Operator
                    <select name="assignee" className="field">
                      <option value="">First free</option>
                      {operators.map((o) => (
                        <option key={o.code} value={o.code}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1 text-sm">
                    Reach truck
                    <select name="equipment" className="field">
                      <option value="">First free</option>
                      {trucks.map((t) => (
                        <option key={t.code} value={t.code} disabled={t.status !== "Available"}>
                          {t.code} ({t.status})
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </ActionForm>
          )}
          {status === "ASSIGNED" && mine && <ActionForm op="acceptTask" data={data} label="Accept task" size="lg" />}
          {status === "ACCEPTED" && mine && (
            <ActionForm op="scanSource" data={data} label="Confirm pallet" size="lg" className="grid gap-3">
              <p className="text-sm">
                Go to <b>{task.fromCode}</b> and scan the pallet label.
              </p>
              <ScanField label="Pallet label" expected={task.lpnCode} />
            </ActionForm>
          )}
          {status === "IN_PROGRESS" && mine && (
            <ActionForm op="pickUp" data={data} label="Confirm pickup" size="lg" className="grid gap-3">
              <p className="text-sm">
                Scan the source location <b>{task.fromCode}</b> to pick the pallet up.
              </p>
              <ScanField label="Source location" expected={task.fromCode} />
            </ActionForm>
          )}
          {status === "TRAVELLING" && mine && (
            <ActionForm op="scanDestination" data={data} label="Check location" size="lg" className="grid gap-3">
              <p className="text-sm">
                Drive to <b className="text-lg">{task.toCode}</b> and scan its label.
              </p>
              <ScanField label="Destination location" expected={task.toCode} />
            </ActionForm>
          )}
          {status === "AWAITING_CONFIRMATION" && mine && <ActionForm op="confirmPlacement" data={data} label="Confirm placement" size="lg" />}
          {status === "DONE" && (
            <p className="text-sm">
              Placed in <CodeLink href={`/locations/${task.toCode}`}>{task.toCode!}</CodeLink> at {when(task.completedAt)}; the stock is available.
              {others[0] && (
                <>
                  {" "}
                  Next open task: <CodeLink href={`/inbound/task/${others[0].id}`}>{refNo("PT", others[0].id)}</CodeLink>.
                </>
              )}
            </p>
          )}
          {status === "EXCEPTION" && <p className="text-sm text-tone-danger-fg">{task.exceptionNote}. Free a position or have a supervisor choose one; the rules cannot be bypassed.</p>}
          {!mine && !finished && status !== "OPEN" && <p className="text-sm text-muted-foreground">Assigned to {task.assignee?.name}. Only they or a supervisor can work it.</p>}
          <div className="flex flex-wrap gap-2">
            {mine && ACTIVE_TASKS.includes(status) && <ActionForm op="pauseTask" data={data} label={task.pausedAt ? "Resume" : "Pause"} variant="outline" />}
            {supervise && ["ASSIGNED", "ACCEPTED"].includes(status) && (
              <ActionDialog op="assignTask" data={data} label="Reassign" submit="Reassign">
                <label className="grid gap-1 text-sm">
                  Operator
                  <select name="assignee" className="field" required>
                    {operators.map((o) => (
                      <option key={o.code} value={o.code}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
              </ActionDialog>
            )}
            {supervise && !finished && status !== "AWAITING_CONFIRMATION" && (
              <ActionDialog op="override" data={data} label="Choose another position" description="The position must pass every rule. The choice and reason are recorded." submit="Change destination">
                <label className="grid gap-1 text-sm">
                  Position code
                  <input name="location" required placeholder="R07-S01-L02-P01" className="field font-mono" />
                </label>
                <Reason />
              </ActionDialog>
            )}
            {supervise && ["OPEN", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "EXCEPTION"].includes(status) && (
              <ActionDialog op="cancelTask" data={data} label="Cancel task" submit="Cancel task">
                <Reason />
              </ActionDialog>
            )}
          </div>
        </div>
      </Section>

      {rec?.pallet && (
        <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
          <Section title="Recommended positions" description={`${rec.pallet.sku.name} · ${Math.round(rec.pallet.profile.weightKg)} kg · velocity class ${rec.pallet.profile.velocity} · highest level allowed ${maxLevel}. FIFO decides what is picked later, not where this is stored.`}>
            {rec.candidates.length === 0 ? (
              <p className="text-sm font-medium text-tone-danger-fg">No position passes the storage rules.</p>
            ) : (
              <ol className="grid gap-2 md:grid-cols-3">
                {rec.candidates.map((c, i) => (
                  <li key={c.code} className={`rounded-md border p-2 text-xs ${c.code === task.toCode ? "border-primary bg-tone-info" : ""}`}>
                    <p className="flex justify-between gap-1">
                      <b className="text-sm">
                        {i + 1}. {c.code}
                      </b>
                    </p>
                    <p>
                      Face {c.rackRow} · section {c.bay} · level {c.level} · position {c.position}
                    </p>
                    <p className="text-muted-foreground">{c.distanceM === null ? "Distance not given: equipment access not verified" : `About ${c.distanceM} m from staging (provisional estimate)`}</p>
                    <ul className="mt-1 list-disc pl-4">
                      {c.reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            )}
            {task.overrideReason && <p className="mt-2 text-xs">Destination chosen by a supervisor: {task.overrideReason}</p>}
          </Section>
          <Section title={target ? `Face ${target.rackRow}, section ${target.bay}` : "Rack elevation"} description="Five levels, two positions.">
            {target ? (
              <div className="space-y-1">
                {[5, 4, 3, 2, 1].map((level) => (
                  <div key={level} className="grid grid-cols-[3.5rem_1fr_1fr] items-center gap-1 text-xs">
                    <span className="text-muted-foreground">Level {level}</span>
                    {face
                      .filter((p) => p.level === level)
                      .sort((a, b) => a.position - b.position)
                      .map((p) => {
                        const chosen = p.code === task.toCode;
                        const label = chosen ? "Destination" : p.blocked ? "Blocked" : p.occupied ? "Occupied" : p.reserved ? "Reserved" : level > maxLevel ? "Too high" : "Empty";
                        return (
                          <span
                            key={p.code}
                            title={p.code}
                            className={`rounded border-b-4 border-b-navy/60 px-2 py-2 text-center ${chosen ? "border-primary bg-primary font-semibold text-primary-foreground" : p.blocked ? "bg-tone-danger" : p.occupied ? "bg-navy/20" : p.reserved ? "bg-tone-info" : level > maxLevel ? "bg-muted text-muted-foreground" : "border border-dashed"}`}
                          >
                            {label}
                          </span>
                        );
                      })}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No destination.</p>
            )}
          </Section>
        </div>
      )}

      <Section title="Record">
        <Facts
          items={[
            ["Employee", task.assignee?.name ?? "Unassigned"],
            ["Reach truck", task.equipmentCode ?? "–"],
            ["Created", when(task.createdAt)],
            ["Waiting before acceptance", duration(minutesBetween(task.createdAt, task.acceptedAt ?? (finished ? null : now)))],
            ["Processing", duration(minutesBetween(task.startedAt, task.completedAt ?? (finished ? null : now)))],
            ["Planning value", `${INBOUND.putawayMinutes} min a pallet`],
            ["Paused", task.pausedMinutes ? `${task.pausedMinutes} min` : "Never"],
            ["Licence plate", <Link key="l" href={`/lpns/${task.lpnCode}`} className="text-primary hover:underline">{task.lpnCode}</Link>],
            ["Last confirmed zone", status === "DONE" ? "Reserve racking" : status === "TRAVELLING" || status === "AWAITING_CONFIRMATION" ? "In transit" : "Inbound"],
          ]}
        />
      </Section>

      <Section title="History">
        <Grid head={["When", "Who", "Action", "Detail"]} empty="No history recorded." rows={trail.map((e) => [when(e.occurredAt), `${e.user.name} (${e.role ?? "–"})`, words(e.action), [e.detail, e.reason].filter(Boolean).join(" · ") || "–"])} />
      </Section>
    </div>
  );
}
