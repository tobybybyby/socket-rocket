/**
 * Plays one shipment through the inbound services as a queue of timed events. The guided
 * demonstration steps through it; the demonstration history runs it to the end at once.
 * Every effect goes through the same services a person uses.
 */
import type { PrismaClient } from "../../generated/prisma/client";
import type { DataOrigin } from "../../generated/prisma/enums";
import { QC_CHECKS, type QcCheck } from "../../domain/inbound";
import { RuleViolation } from "../../domain/errors";
import type { Ctx } from "./core";
import * as yard from "./yard";
import { receivePallet } from "./receiving";
import { completeInspection, startInspection } from "./quality";
import * as putaway from "./putaway";

export interface FlowSpec {
  supplierCode: string;
  /** Product and number of full pallets. */
  lines: { sku: string; pallets: number }[];
  dockPreference: string;
  /** Minutes after the slot starts that the vehicle reaches the gate. Negative is early. */
  arrivalOffset: number;
  /** 1-based pallet that fails inspection. */
  failPallet?: number;
  /** Reach trucks are out of service until staging is full. */
  congestion?: boolean;
  /** The first put-away scans the wrong position once. */
  wrongScan?: boolean;
  plate: string;
  unloadMethod?: "PALLETISED" | "FLOOR_LOADED";
}

interface FlowEvent {
  at: number;
  seq: number;
  kind: string;
  pallet?: number;
  task?: number;
  tries?: number;
}

export interface FlowLog {
  at: number;
  text: string;
  tone: "neutral" | "success" | "warning" | "danger";
}

export interface FlowState {
  spec: FlowSpec;
  slotAt: number;
  asnNo: string;
  clock: number;
  seq: number;
  events: FlowEvent[];
  log: FlowLog[];
  visitId?: number;
  unloaded: number;
  palletIds: number[];
  qcFreeAt: number;
  wrongScanDone?: boolean;
  trucksRestored?: boolean;
}

const minute = 60_000;
const total = (spec: FlowSpec) => spec.lines.reduce((n, l) => n + l.pallets, 0);

export function newFlow(spec: FlowSpec, asnNo: string, start: Date, slotAt: Date): FlowState {
  return {
    spec, asnNo, slotAt: slotAt.getTime(), clock: start.getTime(), seq: 1, log: [], unloaded: 0, palletIds: [], qcFreeAt: 0,
    events: [{ at: start.getTime(), seq: 0, kind: "asn" }],
  };
}

export const nextEventAt = (state: FlowState) => state.events[0]?.at ?? null;
export const flowFinished = (state: FlowState) => state.events.length === 0;

async function operators(db: PrismaClient) {
  const users = await db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } });
  const of = (role: string) => users.filter((u) => u.role === role).map((u) => u.id);
  return {
    supervisor: of("SHIFT_SUPERVISOR")[0],
    gate: of("GATE_OFFICER")[0],
    receiving: of("RECEIVING_OPERATOR")[0],
    qc: of("QC_INSPECTOR")[0],
    forklifts: of("FORKLIFT_OPERATOR").slice(0, 2),
  };
}

/** Runs the earliest event. Returns false when nothing is left. */
export async function stepFlow(db: PrismaClient, state: FlowState, origin: DataOrigin): Promise<boolean> {
  const event = state.events.shift();
  if (!event) return false;
  state.clock = Math.max(state.clock, event.at);
  const at = new Date(state.clock);
  const staff = await operators(db);
  const ctx = (userId: number): Ctx => ({ db, userId, at, origin });
  const later = (kind: string, minutes: number, extra: Partial<FlowEvent> = {}) => {
    state.events.push({ ...extra, kind, at: state.clock + Math.round(minutes * minute), seq: state.seq++ });
    state.events.sort((a, b) => a.at - b.at || a.seq - b.seq);
  };
  const log = (text: string, tone: FlowLog["tone"] = "neutral") => state.log.push({ at: state.clock, text, tone });
  const { spec } = state;
  const id = () => state.visitId!;

  try {
    switch (event.kind) {
      case "asn": {
        const supplier = await db.supplier.findUniqueOrThrow({ where: { code: spec.supplierCode } });
        const skus = await db.sku.findMany({ where: { code: { in: spec.lines.map((l) => l.sku) } } });
        const day = new Date(state.clock + 7 * 3_600_000).toISOString().slice(2, 10).replaceAll("-", "");
        await yard.createAsn(ctx(staff.gate), {
          asnNo: state.asnNo, poNo: `PO-${state.asnNo.slice(4)}`, supplierId: supplier.id, expectedAt: new Date(state.slotAt),
          vehiclePlate: spec.plate, unloadMethod: spec.unloadMethod,
          lines: spec.lines.map((line, i) => {
            const sku = skus.find((s) => s.code === line.sku)!;
            return { skuId: sku.id, lotNo: `L${day}-${state.asnNo.slice(4)}${i + 1}`, quantity: sku.unitsPerPallet * line.pallets, pallets: line.pallets };
          }),
        });
        log(`${state.asnNo} received from the supplier: ${total(spec)} pallets.`);
        later("book", 2);
        break;
      }
      case "book": {
        await yard.saveAppointment(ctx(staff.supervisor), {
          dockCode: spec.dockPreference, startsAt: new Date(state.slotAt), asnNo: state.asnNo,
          overrideReason: "Demonstration slot outside the arrival window",
        });
        log(`Appointment confirmed on dock ${spec.dockPreference}.`);
        const arrival = state.slotAt + spec.arrivalOffset * minute;
        later("arrive", Math.max(1, (arrival - state.clock) / minute));
        break;
      }
      case "arrive": {
        const v = await yard.recordArrival(ctx(staff.gate), { plateNo: spec.plate, asnNo: state.asnNo, driverRef: "DRV-DEMO" });
        state.visitId = v.id;
        const late = Math.round((state.clock - state.slotAt) / minute);
        log(`Vehicle ${spec.plate} arrived at Gate 2${late > 30 ? `, ${late} minutes late` : ""}.`, late > 30 ? "warning" : "neutral");
        later("checkin", 4);
        break;
      }
      case "checkin":
        await yard.confirmCheckIn(ctx(staff.gate), id(), { sealNo: `SEAL-${state.asnNo.slice(4)}`, supplierVerified: true });
        log("Gate check-in confirmed; vehicle in the waiting queue.");
        later("dock-assign", 3);
        break;
      case "dock-assign": {
        const busy = await db.vehicleVisit.findMany({ where: { dockCode: { not: null }, dockReleasedAt: null, status: { notIn: ["GATE_OUT", "REJECTED"] } } });
        const dock = [spec.dockPreference, "I1", "I2"].find((d) => !busy.some((b) => b.dockCode === d));
        if (!dock) {
          later("dock-assign", 10);
          log("Both inbound docks are busy; the vehicle keeps waiting.", "warning");
          break;
        }
        await yard.assignDock(ctx(staff.supervisor), id(), dock);
        log(`Dock ${dock} assigned.`);
        later("dock", 4);
        break;
      }
      case "dock":
        await yard.confirmDocking(ctx(staff.receiving), id());
        log("Vehicle docked.");
        later("unload-start", 3);
        break;
      case "unload-start":
        await yard.startUnloading(ctx(staff.receiving), id());
        if (spec.congestion) {
          await db.equipment.updateMany({ where: { type: "Reach truck" }, data: { status: "Maintenance" } });
          log("Reach trucks are out of service: pallets will collect in staging.", "warning");
        }
        log("Unloading started: two unloaders and one electric pallet truck.");
        later("unload", 60 / 18);
        break;
      case "unload": {
        const pallet = await yard.unloadPallet(ctx(staff.receiving), id());
        state.unloaded++;
        state.palletIds.push(pallet.id);
        log(`Pallet ${state.unloaded} of ${total(spec)} unloaded to ${pallet.stagingCode}.`);
        later("receive", 1, { pallet: pallet.id });
        if (state.unloaded < total(spec)) later("unload", 60 / 18);
        else later("unload-end", 2);
        break;
      }
      case "receive": {
        const pallet = await db.inboundPallet.findUniqueOrThrow({ where: { id: event.pallet! }, include: { line: { include: { sku: true } } } });
        await receivePallet(ctx(staff.receiving), pallet.id, { sku: pallet.line.sku.code, lotNo: pallet.line.lotNo!, quantity: pallet.plannedQty, packagingOk: true });
        const start = Math.max(state.clock, state.qcFreeAt);
        state.qcFreeAt = start + 2.5 * minute;
        later("qc-start", (start - state.clock) / minute + 0.25, { pallet: pallet.id });
        break;
      }
      case "qc-start":
        await startInspection(ctx(staff.qc), event.pallet!);
        later("qc-end", 2, { pallet: event.pallet });
        break;
      case "qc-end": {
        const pallet = await db.inboundPallet.findUniqueOrThrow({ where: { id: event.pallet! } });
        const fails = spec.failPallet === state.palletIds.indexOf(pallet.id) + 1;
        const result = await completeInspection(ctx(staff.qc), pallet.id, {
          outcome: fails ? "FAILED" : "PASSED",
          checks: (Object.keys(QC_CHECKS) as QcCheck[]).filter((c) => !fails || (c !== "damage" && c !== "packaging")),
          heldQty: 0,
          sampled: pallet.sampleRequired,
          defectCategory: fails ? "Broken product" : undefined,
          comments: fails ? "Cartons crushed and product broken on inspection" : undefined,
        });
        log(fails ? `${pallet.code} failed inspection and moved to quarantine (${result.heldLpn}).` : `${pallet.code} passed inspection as ${result.lpnCode}.`, fails ? "danger" : "success");
        if (!fails) later("dispatch", 0);
        break;
      }
      case "dispatch": {
        const mine = await db.inboundPallet.findMany({ where: { id: { in: state.palletIds }, lpnCode: { not: null } }, select: { lpnCode: true } });
        const open = await db.task.findMany({ where: { type: "PUTAWAY", status: "OPEN", lpnCode: { in: mine.map((p) => p.lpnCode!) } }, orderBy: { id: "asc" } });
        for (const task of open) {
          let assigned = false;
          for (const driver of staff.forklifts) {
            const busy = await db.task.count({ where: { type: "PUTAWAY", assigneeId: driver, status: { in: ["ASSIGNED", "ACCEPTED", "IN_PROGRESS", "TRAVELLING", "AWAITING_CONFIRMATION"] } } });
            const truck = await db.equipment.count({ where: { type: "Reach truck", status: "Available" } });
            if (busy || !truck) continue;
            await putaway.assignTask(ctx(driver), task.id);
            await putaway.acceptTask(ctx(driver), task.id);
            later("scan-source", 0.5, { task: task.id });
            assigned = true;
            break;
          }
          if (!assigned) break;
        }
        break;
      }
      case "scan-source":
      case "pick-up":
      case "scan-destination":
      case "confirm": {
        const task = await db.task.findUniqueOrThrow({ where: { id: event.task! } });
        const who = ctx(task.assigneeId!);
        if (event.kind === "scan-source") {
          await putaway.scanSource(who, task.id, task.lpnCode!);
          later("pick-up", 0.5, { task: task.id });
        } else if (event.kind === "pick-up") {
          await putaway.pickUp(who, task.id, task.fromCode!);
          later("scan-destination", 1.3, { task: task.id });
        } else if (event.kind === "scan-destination") {
          if (spec.wrongScan && !state.wrongScanDone) {
            state.wrongScanDone = true;
            const other = task.toCode!.replace(/P0([12])$/, (_, p) => `P0${p === "1" ? 2 : 1}`);
            await putaway.scanDestination(who, task.id, other).catch((e) => {
              if (!(e instanceof RuleViolation)) throw e;
              log(`Wrong scan at ${other}: ${e.message}`, "danger");
            });
            later("scan-destination", 1, { task: task.id });
            break;
          }
          await putaway.scanDestination(who, task.id, task.toCode!);
          later("confirm", 0.6, { task: task.id });
        } else {
          await putaway.confirmPlacement(who, task.id);
          log(`${task.lpnCode} confirmed in ${task.toCode}: now available.`, "success");
          later("dispatch", 0);
        }
        break;
      }
      case "unload-end":
        await yard.completeUnloading(ctx(staff.receiving), id());
        log("Unloading complete.", "success");
        later("documents", 5);
        break;
      case "documents": {
        const waiting = await db.inboundPallet.count({ where: { visitId: id(), receivedAt: null } });
        if (waiting) {
          later("documents", 2);
          break;
        }
        await yard.completeDocumentation(ctx(staff.receiving), id());
        log("Receiving documents completed.");
        later("release", 2);
        break;
      }
      case "release":
        await yard.releaseDock(ctx(staff.receiving), id());
        log("Dock released.");
        later("gate-out", 8);
        break;
      case "gate-out":
        await yard.gateOut(ctx(staff.gate), id());
        log("Vehicle left the site. Inspection and put-away continue independently.", "success");
        break;
    }
  } catch (error) {
    if (!(error instanceof RuleViolation)) throw error;
    const tries = (event.tries ?? 0) + 1;
    if (tries === 1) log(error.message, "warning");
    if (error.code === "STAGING_FULL" && spec.congestion && !state.trucksRestored) {
      state.trucksRestored = true;
      later("trucks-back", 8);
    }
    if (tries > 60) log(`Stopped retrying: ${error.message}`, "danger");
    else later(event.kind, 3, { pallet: event.pallet, task: event.task, tries });
  }

  if (event.kind === "trucks-back") {
    await db.equipment.updateMany({ where: { type: "Reach truck" }, data: { status: "Available" } });
    log("Reach trucks back in service; put-away clears staging.", "success");
    later("dispatch", 0);
  }
  return true;
}

export async function runFlow(db: PrismaClient, state: FlowState, origin: DataOrigin) {
  for (let i = 0; i < 2000 && (await stepFlow(db, state, origin)); i++);
}
