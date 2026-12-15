/** The request's snapshot: recorded data, or the demonstration copy when this browser is in one. */
import { appNow, getDb, inSimulation } from "../db";
import { loadControlSim, CONTROL_SCENARIOS } from "../control/simulation";
import { loadDemoDay, loadOutbound, loadSim, SCENARIOS } from "../sim";
import { SCENARIOS as FULFILMENT } from "../outbound/scenarios";
import { requireUser } from "../session";
import { twinSnapshot } from "./snapshot";
import type { RoleCode } from "../../domain/rbac";

export interface EngineInfo {
  engine: "inbound" | "outbound" | "control" | "day" | null;
  label: string;
  /** Whether "advance" from the twin can move this demonstration on. */
  playable: boolean;
  last: string | null;
  finished: boolean;
}

export async function engineInfo(): Promise<EngineInfo> {
  if (!(await inSimulation())) return { engine: null, label: "Recorded data", playable: false, last: null, finished: false };
  const sim = await loadSim();
  if (sim) return { engine: "inbound", label: `Inbound ${sim.scenario}: ${SCENARIOS[sim.scenario].title}`, playable: true, last: sim.flow.log.at(-1)?.text ?? null, finished: sim.flow.events.length === 0 };
  const out = await loadOutbound();
  if (out) return { engine: "outbound", label: FULFILMENT[out.scenario].title, playable: true, last: out.log.at(-1)?.text ?? null, finished: out.index >= FULFILMENT[out.scenario].steps.length };
  if (await loadDemoDay()) return { engine: "day", label: "Demonstration day", playable: false, last: null, finished: false };
  const control = await loadControlSim();
  if (control) {
    return {
      engine: "control", label: `Scenario ${control.scenario}: ${CONTROL_SCENARIOS[control.scenario].title}`, playable: true,
      last: control.log.at(-1)?.text ?? null, finished: control.index >= CONTROL_SCENARIOS[control.scenario].steps.length,
    };
  }
  return { engine: null, label: "Demonstration copy", playable: false, last: null, finished: false };
}

export async function currentSnapshot(pickDays?: number) {
  const user = await requireUser();
  const simulated = await inSimulation();
  const info = await engineInfo();
  const snapshot = await twinSnapshot(await getDb(), {
    now: await appNow(),
    viewer: { role: user.role as RoleCode },
    mode: simulated ? "demo" : "recorded",
    modeLabel: info.label,
    engine: info.engine,
    pickDays,
  });
  return { snapshot, info, user };
}
