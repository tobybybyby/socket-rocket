/** The writes behind the analytics screens, each checked and audited. Stock is never written here. */
import { COST_PARAMETERS, type CostKey, type Rates } from "../../domain/analytics/cost";
import { BASELINE, calculate, type Inputs } from "../../domain/analytics/planning";
import { RuleViolation } from "../../domain/errors";
import type { PrismaClient, User } from "../../generated/prisma/client";
import { employees } from "./facts";
import { dayPlan, hhmm, planConflicts, SHIFT, standardPlan } from "./workforce";

export interface Ctx { db: PrismaClient; user: User; at: Date }

const audit = (ctx: Ctx, action: string, entityType: string, entityId: string, detail: string, extra: { fromState?: string; toState?: string; reason?: string } = {}) =>
  ctx.db.auditLog.create({ data: { userId: ctx.user.id, role: ctx.user.role, occurredAt: ctx.at, action, entityType, entityId, detail, ...extra } });

export const requiredPickers = () => ({ pickers: calculate(BASELINE).waves.map((w) => w.pooled) });

/** Moves one planned block, keeping its length. Refused when it would create a new hard conflict. */
export async function moveAssignment(ctx: Ctx, input: { day: string; index: number; startMin: number; userCode?: string }) {
  const people = await employees(ctx.db);
  const { blocks, edited } = await dayPlan(ctx.db, people, input.day);
  const block = blocks[input.index];
  if (!block) throw new RuleViolation("PLAN", "That assignment no longer exists. Reload the page.");
  const length = block.endMin - block.startMin;
  const start = Math.round(input.startMin / 15) * 15;
  const moved = { ...block, user: input.userCode ?? block.user, startMin: start, endMin: start + length };
  if (moved.startMin < SHIFT.startMin - 60 || moved.endMin > SHIFT.endMin + 120) throw new RuleViolation("PLAN", "That is outside the employee's available hours, overtime included.");
  const next = blocks.map((b, i) => (i === input.index ? moved : b));
  const hard = (list: typeof blocks) => planConflicts(list, people, { pickers: [0, 0] }).filter((c) => ["Overlap", "Equipment", "Qualification", "Availability"].includes(c.kind)).map((c) => c.detail);
  const before = new Set(hard(blocks));
  const fresh = hard(next).filter((d) => !before.has(d));
  if (fresh.length) throw new RuleViolation("PLAN", fresh[0]);
  await ctx.db.$transaction(async (tx) => {
    if (!edited) await tx.scheduleAssignment.createMany({ data: blocks.map((b) => ({ day: input.day, userCode: b.user, stage: b.stage, startMin: b.startMin, endMin: b.endMin, equipmentCode: b.equipment, updatedAt: ctx.at })) });
    const rows = await tx.scheduleAssignment.findMany({ where: { day: input.day, userCode: block.user, stage: block.stage, startMin: block.startMin }, take: 1 });
    await tx.scheduleAssignment.update({ where: { id: rows[0].id }, data: { userCode: moved.user, startMin: moved.startMin, endMin: moved.endMin, updatedAt: ctx.at } });
  });
  await audit(ctx, "SCHEDULE_CHANGE", "ScheduleAssignment", `${input.day}:${block.user}`, `${block.stage} moved`, { fromState: `${block.user} ${hhmm(block.startMin)}`, toState: `${moved.user} ${hhmm(moved.startMin)}` });
  return `Saved: ${moved.user} from ${hhmm(moved.startMin)}.`;
}

export async function resetPlan(ctx: Ctx, day: string) {
  const { count } = await ctx.db.scheduleAssignment.deleteMany({ where: { day } });
  if (count) await audit(ctx, "SCHEDULE_RESET", "ScheduleAssignment", day, `${count} planned blocks returned to the standard plan`);
  return count ? "Standard plan restored." : "The day already follows the standard plan.";
}

export async function assignTask(ctx: Ctx, taskId: number, userCode: string) {
  const [task, person, people] = await Promise.all([ctx.db.task.findUnique({ where: { id: taskId } }), ctx.db.user.findUnique({ where: { code: userCode } }), employees(ctx.db)]);
  if (!task || task.completedAt || ["DONE", "CANCELLED"].includes(task.status)) throw new RuleViolation("TASK", "That task is closed.");
  if (task.startedAt) throw new RuleViolation("TASK", "The task has started; reassign it from its own screen.");
  const e = people.find((p) => p.code === userCode);
  if (!person || !e || !e.active || !e.rostered) throw new RuleViolation("RESOURCE", "Choose someone on the roster.");
  const stage = task.type === "REPLENISHMENT" ? "replenishment" : task.type === "PUTAWAY" ? "putaway" : null;
  if (stage && e.primary !== stage && !e.secondary.includes(stage)) throw new RuleViolation("QUALIFICATION", `${person.name} is not qualified for ${stage}.`);
  await ctx.db.task.update({ where: { id: taskId }, data: { assigneeId: person.id, status: "ASSIGNED" } });
  await audit(ctx, "TASK_ASSIGN", "Task", String(taskId), `Assigned to ${person.code}`, { fromState: task.status, toState: "ASSIGNED" });
  return `Task ${taskId} assigned to ${person.name}.`;
}

export async function loadRates(db: PrismaClient): Promise<Rates> {
  return Object.fromEntries((await db.costParameter.findMany()).map((r) => [r.key, { value: r.value, status: r.status }])) as Rates;
}

export async function saveCosts(ctx: Ctx, rates: { key: CostKey; value: string }[], status: string) {
  let changed = 0;
  const current = await loadRates(ctx.db);
  for (const { key, value } of rates) {
    if (value === "") {
      if (current[key]) {
        await ctx.db.costParameter.delete({ where: { key } });
        await audit(ctx, "COST_CLEAR", "CostParameter", key, COST_PARAMETERS[key][0], { fromState: String(current[key]!.value), toState: "Missing" });
        changed++;
      }
      continue;
    }
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw new RuleViolation("NUMBER", `${COST_PARAMETERS[key][0]} must be zero or more.`);
    if (current[key]?.value === n) continue;
    await ctx.db.costParameter.upsert({ where: { key }, create: { key, value: n, status, updatedById: ctx.user.id, updatedAt: ctx.at }, update: { value: n, status, updatedById: ctx.user.id, updatedAt: ctx.at } });
    await audit(ctx, "COST_SET", "CostParameter", key, `${COST_PARAMETERS[key][0]} (${status.toLowerCase()})`, { fromState: current[key] ? String(current[key]!.value) : "Missing", toState: String(n) });
    changed++;
  }
  return changed ? `${changed} cost inputs saved.` : "Nothing changed.";
}

/** Synthetic rates so that the cost screens can be shown. Never overwrites an entered value. */
export async function loadDemoCosts(ctx: Ctx) {
  const current = await loadRates(ctx.db);
  const rows = (Object.keys(COST_PARAMETERS) as CostKey[]).filter((k) => !current[k] && COST_PARAMETERS[k][2] !== null);
  for (const key of rows) await ctx.db.costParameter.create({ data: { key, value: COST_PARAMETERS[key][2]!, status: "SYNTHETIC", updatedById: ctx.user.id, updatedAt: ctx.at } });
  await audit(ctx, "COST_DEMO", "CostParameter", "all", `${rows.length} synthetic demonstration rates added`);
  return `${rows.length} synthetic rates added.`;
}

const cleanInputs = (raw: Record<string, number>): Inputs => {
  const inputs = Object.fromEntries(Object.keys(BASELINE).map((k) => [k, Number(raw[k] ?? BASELINE[k as keyof Inputs])])) as unknown as Inputs;
  const errors = calculate(inputs).errors;
  if (errors.length) throw new RuleViolation("SCENARIO", errors[0]);
  return inputs;
};

export async function saveScenario(ctx: Ctx, input: { id?: number; name: string; inputs: Record<string, number> }) {
  const name = input.name.trim().slice(0, 60);
  if (name.length < 3) throw new RuleViolation("SCENARIO", "Give the scenario a name of at least 3 characters.");
  const data = { name, inputs: JSON.stringify(cleanInputs(input.inputs)), updatedAt: ctx.at };
  const row = input.id ? await ctx.db.savedScenario.update({ where: { id: input.id }, data }) : await ctx.db.savedScenario.create({ data: { ...data, createdById: ctx.user.id, createdAt: ctx.at } });
  await audit(ctx, "SCENARIO_SAVE", "SavedScenario", String(row.id), name);
  return input.id ? `"${name}" updated.` : `"${name}" saved.`;
}

export async function deleteScenario(ctx: Ctx, id: number) {
  const row = await ctx.db.savedScenario.delete({ where: { id } });
  await audit(ctx, "SCENARIO_DELETE", "SavedScenario", String(id), row.name);
  return `"${row.name}" deleted.`;
}

export async function review(ctx: Ctx, input: { key: string; status: string; reason: string; assignee: string }) {
  if (input.status === "DISMISSED" && input.reason.length < 5) throw new RuleViolation("REASON", "Give a reason for dismissing it.");
  if (input.status === "ASSIGNED" && !input.assignee) throw new RuleViolation("ASSIGNEE", "Choose who investigates.");
  const data = { status: input.status, reason: input.reason || null, assigneeCode: input.assignee || null, updatedById: ctx.user.id, updatedAt: ctx.at };
  await ctx.db.recommendationState.upsert({ where: { key: input.key }, create: { key: input.key, ...data }, update: data });
  await audit(ctx, `RECOMMENDATION_${input.status}`, "Recommendation", input.key, input.assignee ? `Assigned to ${input.assignee}` : "Recorded", { reason: input.reason || undefined });
  return input.status === "DISMISSED" ? "Dismissed." : input.status === "ASSIGNED" ? "Investigation assigned." : "Marked as reviewed.";
}
export { standardPlan };
