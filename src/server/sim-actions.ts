"use server";

/** Controls of the guided demonstrations. Demo Mode only; recorded data is never written. */
import { DEMO_PROFILES, type DemoProfile } from "../domain/control";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SIM_COOKIE } from "./db";
import { SCENARIOS as OUTBOUND, type ScenarioKey as OutboundKey } from "./outbound/scenarios";
import { isDemoMode, requireUser } from "./session";
import { advanceOutbound, advanceSim, SCENARIOS, startDemoDay, startOutbound, startSim, type ScenarioKey } from "./sim";

async function guard() {
  if (!isDemoMode()) redirect("/unavailable");
  await requireUser();
}

async function enter(to: string): Promise<never> {
  (await cookies()).set(SIM_COOKIE, "1", { httpOnly: true, sameSite: "lax", path: "/" });
  revalidatePath("/", "layout");
  redirect(to);
}

export async function startSimulation(formData: FormData) {
  await guard();
  const key = String(formData.get("scenario")) as ScenarioKey;
  if (!(key in SCENARIOS)) return;
  await startSim(key);
  await enter("/inbound/simulation");
}

export async function startFulfilment(formData: FormData) {
  await guard();
  const key = String(formData.get("scenario")) as OutboundKey;
  if (!(key in OUTBOUND)) return;
  await startOutbound(key);
  await enter("/outbound/simulation");
}

export async function prepareDemoDay(formData: FormData) {
  await guard();
  const profile = DEMO_PROFILES[String(formData.get("profile")) as DemoProfile] ?? DEMO_PROFILES.QUICK;
  await startDemoDay(profile.orders, profile.lines);
  await enter("/picking");
}

export async function exitSimulation(formData?: FormData) {
  await guard();
  (await cookies()).delete(SIM_COOKIE);
  revalidatePath("/", "layout");
  const to = String(formData?.get("to") ?? "");
  redirect(to.startsWith("/") && !to.startsWith("//") ? to : "/inbound/simulation");
}

export async function advanceSimulation(input: { steps?: number; seconds?: number }) {
  await guard();
  const state = await advanceSim({
    steps: input.steps === undefined ? undefined : Math.min(Math.max(1, Math.trunc(input.steps)), 5),
    seconds: input.seconds === undefined ? undefined : Math.min(Math.max(0, input.seconds), 600),
  });
  revalidatePath("/", "layout");
  return { finished: !state || state.flow.events.length === 0 };
}

export async function advanceFulfilment(input: { seconds?: number; stage?: boolean }) {
  await guard();
  const state = await advanceOutbound({
    seconds: input.seconds === undefined ? undefined : Math.min(Math.max(0, input.seconds), 600),
    stage: input.stage === true,
  });
  revalidatePath("/", "layout");
  return { finished: !state || state.index >= OUTBOUND[state.scenario].steps.length };
}
