"use server";

/** Every change made from the analytics screens: plan, rates, scenarios, reviews. None touches stock. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { COST_PARAMETERS, type CostKey } from "../../domain/analytics/cost";
import { RuleViolation } from "../../domain/errors";
import { can, type Permission } from "../../domain/rbac";
import type { ActionState } from "../actions";
import { appNow, getDb } from "../db";
import { requireUser } from "../session";
import * as service from "./service";

async function run(permission: Permission, work: (ctx: service.Ctx) => Promise<string>): Promise<ActionState> {
  const user = await requireUser();
  if (!can(user.role, permission)) return { ok: false, message: "Your role is not allowed to do this." };
  try {
    const message = await work({ db: await getDb(), user, at: await appNow() });
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (error) {
    if (error instanceof RuleViolation) return { ok: false, message: error.message };
    if (error instanceof z.ZodError) return { ok: false, message: error.issues[0].message };
    throw error;
  }
}

export async function moveAssignment(input: { day: string; index: number; startMin: number; userCode?: string }) {
  return run("workforce.schedule", (ctx) => service.moveAssignment(ctx, z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), index: z.number().int().min(0), startMin: z.number().int().min(0).max(1440), userCode: z.string().max(10).optional() }).parse(input)));
}

export async function resetPlan(_: ActionState, form: FormData) {
  return run("workforce.schedule", (ctx) => service.resetPlan(ctx, String(form.get("day"))));
}

export async function assignTask(_: ActionState, form: FormData) {
  return run("workforce.schedule", (ctx) => service.assignTask(ctx, z.coerce.number().int().parse(form.get("taskId")), z.string().min(1, "Choose a person.").parse(form.get("userCode"))));
}

export async function saveCosts(_: ActionState, form: FormData) {
  return run("cost.manage", (ctx) => {
    const status = z.enum(["VERIFIED", "ASSUMED", "SYNTHETIC"]).parse(form.get("status") ?? "ASSUMED");
    const rates = (Object.keys(COST_PARAMETERS) as CostKey[]).map((key) => ({ key, value: String(form.get(key) ?? "").trim() }));
    return service.saveCosts(ctx, rates, status);
  });
}

export async function loadDemoCosts() {
  return run("cost.manage", (ctx) => service.loadDemoCosts(ctx));
}

export async function saveScenario(input: { id?: number; name: string; inputs: Record<string, number> }) {
  return run("scenario.manage", (ctx) => service.saveScenario(ctx, input));
}

export async function deleteScenario(id: number) {
  return run("scenario.manage", (ctx) => service.deleteScenario(ctx, id));
}

export async function reviewRecommendation(_: ActionState, form: FormData) {
  return run("recommendation.review", (ctx) =>
    service.review(ctx, z.object({ key: z.string().min(1).max(80), status: z.enum(["REVIEWED", "DISMISSED", "ASSIGNED"]), reason: z.string().trim().max(200).default(""), assignee: z.string().max(10).default("") }).parse({ key: form.get("key"), status: form.get("status"), reason: form.get("reason") ?? "", assignee: form.get("assignee") ?? "" })),
  );
}
