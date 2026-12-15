/**
 * The guided inbound demonstration. It works on a copy of the database (prisma/sim.db) so that
 * running or resetting it never touches recorded work. Every step goes through the normal services.
 */
import { ensureControl } from "./control/setup";
import Database from "better-sqlite3";
import { rmSync } from "node:fs";
import type { PrismaClient } from "../generated/prisma/client";
import { dayStart } from "../domain/period";
import { minutesBetween } from "../domain/inbound";
import { clientFor, databaseUrl, releaseClient, simDatabaseUrl } from "./db";
import { flowFinished, newFlow, nextEventAt, stepFlow, type FlowSpec, type FlowState } from "./inbound/flow";
import { ensureInbound } from "./inbound/seed";
import { ensureOutbound } from "./outbound/seed";
import { newScenario, prepareDay, runStep, scenarioSteps, type ScenarioKey as OutKey, type ScenarioState } from "./outbound/scenarios";
import { passRate, shipmentDockToStock } from "./inbound/views";

const HOUR = 3_600_000;
const LINES = [
  { sku: "CB-MCB-1P16", pallets: 7 },
  { sku: "CB-MCB-1P20", pallets: 7 },
  { sku: "CB-MCB-1P25", pallets: 7 },
];
const BASE: FlowSpec = { supplierCode: "SUP-IMPORT", lines: LINES, dockPreference: "I1", arrivalOffset: -5, plate: "51C-777.21" };

export const SCENARIOS = {
  A: { title: "Normal container receipt", about: "21 pallets from Gate 2 to reserve racking, all passing inspection.", spec: BASE },
  B: { title: "Damaged goods", about: "One pallet of 21 fails inspection: 20 are stored and one is locked in quarantine.", spec: { ...BASE, failPallet: 9 } },
  C: { title: "Late supplier arrival", about: "The truck arrives 75 minutes after its slot; punctuality and exceptions record it.", spec: { ...BASE, arrivalOffset: 75 } },
  D: { title: "Staging congestion", about: "Reach trucks are out of service until the dock area fills and unloading has to stop.", spec: { ...BASE, congestion: true } },
  E: { title: "Incorrect put-away scan", about: "An operator scans the wrong position; nothing is posted until the right one is scanned.", spec: { ...BASE, wrongScan: true } },
} as const;
export type ScenarioKey = keyof typeof SCENARIOS;

export interface SimMetrics {
  physical: number;
  available: number;
  reserveUsed: number;
  reserveTotal: number;
  quarantine: number;
  staging: number;
  passRate: number | null;
  dockToStock: number | null;
  exceptions: number;
}

export interface SimState {
  scenario: ScenarioKey;
  startedAt: number;
  flow: FlowState;
  before: SimMetrics;
}

const simFile = () => simDatabaseUrl().slice("file:".length);

/** Quantities cover the three demonstration products only, all counted in pieces. */
export async function metrics(db: PrismaClient, asnNo: string): Promise<SimMetrics> {
  const [balances, reserveUsed, reserveTotal, quarantine, staged, exceptions, visits] = await Promise.all([
    db.inventoryBalance.findMany({ where: { sku: { code: { in: LINES.map((l) => l.sku) } } } }),
    db.location.count({ where: { type: "RESERVE", balances: { some: {} } } }),
    db.location.count({ where: { type: "RESERVE" } }),
    db.inventoryBalance.count({ where: { location: { type: "QUARANTINE" } } }),
    db.location.count({ where: { type: "INBOUND_STAGING", balances: { some: {} } } }),
    db.opsException.count({ where: { resolvedAt: null } }),
    db.vehicleVisit.findMany({
      where: { inboundOrder: { asnNo } },
      include: { inboundOrder: { include: { supplier: true, lines: { include: { sku: true } } } }, appointment: true, pallets: { include: { line: { include: { sku: true, inboundOrder: { include: { supplier: true } } } }, visit: true } } },
    }),
  ]);
  const sum = (rows: typeof balances) => rows.reduce((n, b) => n + b.quantity, 0);
  return {
    physical: sum(balances),
    available: sum(balances.filter((b) => b.status === "AVAILABLE")),
    reserveUsed,
    reserveTotal,
    quarantine,
    staging: staged,
    passRate: passRate(visits.flatMap((v) => v.pallets)).value,
    dockToStock: shipmentDockToStock(visits).value,
    exceptions,
  };
}

async function save(db: PrismaClient, state: SimState) {
  const entries = [
    ["sim", JSON.stringify(state)],
    ["simClock", new Date(state.flow.clock).toISOString()],
  ];
  for (const [key, value] of entries) await db.systemMeta.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export async function loadSim(): Promise<SimState | null> {
  try {
    const row = await clientFor(simDatabaseUrl()).systemMeta.findUnique({ where: { key: "sim" } });
    return row ? (JSON.parse(row.value) as SimState) : null;
  } catch {
    return null;
  }
}

// One change to the demonstration at a time, however many requests arrive.
let chain: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work);
  chain = next.catch(() => undefined);
  return next;
}

/** Replaces the demonstration database with a copy of the current data. Recorded data is only read. */
async function freshCopy() {
  await releaseClient(simDatabaseUrl());
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(simFile() + suffix, { force: true });
  const source = new Database(databaseUrl().slice("file:".length), { readonly: true });
  try {
    await source.backup(simFile());
  } finally {
    source.close();
  }
  const db = clientFor(simDatabaseUrl());
  await ensureInbound(db);
  await ensureOutbound(db);
  await ensureControl(db);
  return db;
}

/** A fresh copy of the current data, ready at 09:00 the next day. */
export function startSim(scenario: ScenarioKey) {
  return exclusive(async () => {
    const db = await freshCopy();

    const tomorrow = dayStart(Date.now()) + 24 * HOUR;
    const start = new Date(tomorrow + 9 * HOUR);
    const slot = new Date(tomorrow + 10.5 * HOUR);
    // In the copy only: clear the docks and close bookings that would already be over.
    const open = await db.vehicleVisit.findMany({ where: { status: { notIn: ["GATE_OUT", "REJECTED"] }, pallets: { none: {} } } });
    for (const v of open) await db.vehicleVisit.update({ where: { id: v.id }, data: { status: "GATE_OUT", departedAt: new Date(), dockReleasedAt: new Date() } });
    await db.dockAppointment.updateMany({ where: { status: "BOOKED", startsAt: { lt: slot } }, data: { status: "COMPLETED" } });

    const asnNo = `ASN-SIM-${scenario}`;
    const flow = newFlow(SCENARIOS[scenario].spec, asnNo, start, slot);
    const state: SimState = { scenario, startedAt: start.getTime(), flow, before: await metrics(db, asnNo) };
    await save(db, state);
    return state;
  });
}

/** Runs `steps` events, or every event due within `seconds` of simulated time. */
export function advanceSim(input: { steps?: number; seconds?: number }) {
  return exclusive(async () => {
    const state = await loadSim();
    if (!state || flowFinished(state.flow)) return state;
    const db = clientFor(simDatabaseUrl());
    const { flow } = state;
    if (input.seconds !== undefined) {
      const target = flow.clock + input.seconds * 1000;
      while ((nextEventAt(flow) ?? Infinity) <= target) await stepFlow(db, flow, "SIMULATOR");
      if (!flowFinished(flow)) flow.clock = target;
    } else {
      // A step is the next thing that says something; silent bookkeeping events run with it.
      for (let i = 0; i < (input.steps ?? 1); i++) {
        const said = flow.log.length;
        while (!flowFinished(flow) && flow.log.length === said) await stepFlow(db, flow, "SIMULATOR");
      }
    }
    await save(db, state);
    return state;
  });
}

/** Timings of the demonstration shipment, for the closing summary. */
export async function simSummary(db: PrismaClient, asnNo: string) {
  const visit = await db.vehicleVisit.findFirst({ where: { inboundOrder: { asnNo } }, include: { pallets: true, appointment: true } });
  if (!visit) return null;
  const last = (dates: (Date | null)[]) => (dates.length && dates.every(Boolean) ? new Date(Math.max(...dates.map((d) => d!.getTime()))) : null);
  const accepted = visit.pallets.filter((p) => p.acceptedQty > 0);
  return {
    pallets: visit.pallets.length,
    stored: accepted.filter((p) => p.availableAt).length,
    held: visit.pallets.filter((p) => p.heldQty > 0).length,
    lateMinutes: visit.appointment ? minutesBetween(visit.appointment.startsAt, visit.gateInAt) : null,
    waiting: minutesBetween(visit.checkedInAt, visit.dockedAt),
    unloading: minutesBetween(visit.unloadStartedAt, visit.unloadEndedAt),
    dockOccupancy: minutesBetween(visit.dockedAt, visit.dockReleasedAt),
    turnaround: minutesBetween(visit.gateInAt, visit.departedAt),
    dockToStock: minutesBetween(visit.dockedAt, last(accepted.map((p) => p.availableAt))),
  };
}

/* Outbound scenarios and the demonstration day use the same copy. */

async function read<T>(key: string): Promise<T | null> {
  try {
    const row = await clientFor(simDatabaseUrl()).systemMeta.findUnique({ where: { key } });
    return row ? (JSON.parse(row.value) as T) : null;
  } catch {
    return null;
  }
}
async function write(db: PrismaClient, key: string, value: string) {
  await db.systemMeta.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export const loadOutbound = () => read<ScenarioState>("outsim");
export const loadDemoDay = () => read<{ day: string; orders: number; lines: number }>("demoday");

async function saveOutbound(db: PrismaClient, state: ScenarioState) {
  await write(db, "outsim", JSON.stringify(state));
  await write(db, "simClock", new Date(state.clock).toISOString());
}

export function startOutbound(scenario: OutKey) {
  return exclusive(async () => {
    const db = await freshCopy();
    const state = await newScenario(db, scenario, new Date());
    await saveOutbound(db, state);
    return state;
  });
}

/** One step, every step due within `seconds` of simulated time, or all steps of the current stage. */
export function advanceOutbound(input: { steps?: number; seconds?: number; stage?: boolean }) {
  return exclusive(async () => {
    const state = await loadOutbound();
    if (!state) return state;
    const db = clientFor(simDatabaseUrl());
    const steps = scenarioSteps(state.scenario);
    if (input.seconds !== undefined) {
      // Waiting time accumulates until the next step is due.
      let waited = (state.note?.waited ?? 0) + input.seconds;
      while (state.index < steps.length && waited >= steps[state.index].minutes * 60) {
        waited -= steps[state.index].minutes * 60;
        await runStep(db, state);
      }
      state.note = { ...state.note, waited };
    } else if (input.stage) {
      const current = steps[state.index]?.stage;
      while (state.index < steps.length && steps[state.index].stage === current) await runStep(db, state);
    } else {
      await runStep(db, state);
    }
    await saveOutbound(db, state);
    return state;
  });
}

export function startDemoDay(orders: number, totalLines?: number) {
  return exclusive(async () => {
    const db = await freshCopy();
    const r = await prepareDay(db, new Date(), orders, totalLines);
    await write(db, "demoday", JSON.stringify({ day: r.day, orders: r.orders, lines: r.lines }));
    await write(db, "simOffset", String(r.clock.getTime() - Date.now()));
    return r;
  });
}

// ───────────── Inventory and exception demonstration ─────────────

/** Reads or changes the state of the control demonstration, one request at a time. */
export const loadControl = <T>() => read<T>("ctrlsim");

export function startControlData(prepare: (db: PrismaClient) => Promise<void>) {
  return exclusive(async () => prepare(await freshCopy()));
}

export function withControlData<T>(work: (db: PrismaClient) => Promise<T>) {
  return exclusive(() => work(clientFor(simDatabaseUrl())));
}
