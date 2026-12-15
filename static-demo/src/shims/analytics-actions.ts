/** Saved what-if scenarios live in this browser only (localStorage); nothing is sent anywhere. */
import type { ActionState } from "./actions";
import { readLocal, writeLocal } from "../local";

export interface StoredScenario { id: number; name: string; inputs: Record<string, number> }

export const listScenarios = () => readLocal<StoredScenario[]>("scenarios", []);

export async function saveScenario(input: { id?: number; name: string; inputs: Record<string, number> }): Promise<ActionState> {
  const name = input.name.trim();
  if (!name) return { ok: false, message: "Give the scenario a name." };
  const all = listScenarios();
  const id = input.id ?? Math.max(0, ...all.map((s) => s.id)) + 1;
  writeLocal("scenarios", [...all.filter((s) => s.id !== id), { id, name, inputs: input.inputs }].sort((a, b) => a.name.localeCompare(b.name)));
  return { ok: true, message: `Scenario "${name}" saved in this browser.` };
}

export async function deleteScenario(id: number): Promise<ActionState> {
  writeLocal("scenarios", listScenarios().filter((s) => s.id !== id));
  return { ok: true, message: "Scenario deleted from this browser." };
}

export async function moveAssignment(_input?: unknown): Promise<ActionState> {
  return { ok: false, message: "Shift plans are read-only in the Pages demo." };
}
