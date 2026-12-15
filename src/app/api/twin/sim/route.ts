/** Drives the existing demonstrations from the twin. Demo Mode only; recorded data is never written. */
import { cookies } from "next/headers";
import { z } from "zod";
import { CONTROL_SCENARIO_KEYS, resetControlSim, startControlSim, stepControlSim } from "@/server/control/simulation";
import { SIM_COOKIE } from "@/server/db";
import { SCENARIOS as OUTBOUND, type ScenarioKey as OutboundKey } from "@/server/outbound/scenarios";
import { currentUser, isDemoMode } from "@/server/session";
import { advanceOutbound, advanceSim, loadOutbound, loadSim, SCENARIOS, startOutbound, startSim, type ScenarioKey } from "@/server/sim";
import { engineInfo } from "@/server/twin/view";

const body = z.discriminatedUnion("op", [
  z.object({ op: z.literal("start"), engine: z.enum(["inbound", "outbound", "control"]), scenario: z.string().max(20) }),
  z.object({ op: z.literal("step"), seconds: z.number().min(0).max(600).optional() }),
  z.object({ op: z.literal("reset") }),
  z.object({ op: z.literal("exit") }),
]);

export async function POST(request: Request) {
  if (!isDemoMode() || !(await currentUser())) return new Response("Not available", { status: 403 });
  // A state-changing request must come from this application's own pages.
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) return new Response("Not allowed", { status: 403 });
  const input = body.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response("Unknown request", { status: 400 });
  const jar = await cookies();
  const data = input.data;
  if (data.op === "start") {
    const control = z.enum(CONTROL_SCENARIO_KEYS).safeParse(data.scenario);
    if (data.engine === "inbound" && data.scenario in SCENARIOS) await startSim(data.scenario as ScenarioKey);
    else if (data.engine === "outbound" && data.scenario in OUTBOUND) await startOutbound(data.scenario as OutboundKey);
    else if (data.engine === "control" && control.success) await startControlSim(control.data);
    else return new Response("Unknown scenario", { status: 400 });
    jar.set(SIM_COOKIE, "1", { httpOnly: true, sameSite: "lax", path: "/" });
  } else if (data.op === "exit") {
    jar.delete(SIM_COOKIE);
  } else {
    const { engine } = await engineInfo();
    if (data.op === "step") {
      if (engine === "inbound") await advanceSim(data.seconds === undefined ? { steps: 1 } : { seconds: data.seconds });
      else if (engine === "outbound") await advanceOutbound(data.seconds === undefined ? {} : { seconds: data.seconds });
      else if (engine === "control") await stepControlSim("next");
    } else if (engine === "inbound") {
      const state = await loadSim();
      if (state) await startSim(state.scenario);
    } else if (engine === "outbound") {
      const state = await loadOutbound();
      if (state) await startOutbound(state.scenario);
    } else if (engine === "control") await resetControlSim();
  }
  return Response.json({ ok: true });
}
