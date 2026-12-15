/**
 * Outbound planning values and pure calculations. Values come from the warehouse documents
 * (knowledge base §7–§10) or are provisional demonstration assumptions (ASSUMPTIONS.md A-26 on).
 */
import { SCHEDULE } from "./control";
import { words } from "./labels";

export const WAVES = [
  { seq: 1, name: "Wave 1", share: 0.3, ...SCHEDULE.wave1 },
  { seq: 2, name: "Wave 2", share: 0.7, ...SCHEDULE.wave2 },
] as const;

/** Store orders close at 15:00 the day before delivery. */
export const CUT_OFF_HOUR = SCHEDULE.cutOffHour;

export const PROFILE = {
  ordersPerDay: 200,
  linesPerOrder: 20,
  peakFactor: 1.3,
  mix: { CARTON: 0.15, UNIT: 0.6, COIL: 0.25 },
  coilsPerDay: 2925,
};

/** Order lines per labour hour, by picking method. */
export const PICK_RATE = { CARTON: 60, UNIT: 99, COIL: 65 } as const;
/** Not stated by any source: minutes for a full pallet, a kit, a carton to pack (A2: 2.4 min per order). */
export const MINUTES = { PALLET: 6, KIT_PICK: 2, PACK_CARTON: 2.4, LOAD_PALLET: 9, REPLENISH_TRAVEL: 2.3, REPLENISH_HANDLE: 4 };

export const VEHICLE = { maxPallets: 4, maxWeightKg: 2500, maxVolumeM3: 14, loadMinutes: 45 };
export const STAGING = { lanes: 8, positionsPerLane: 4 };
export const PACK_TOLERANCE_PCT = 2;
export const CARTON = { tareKg: 0.4, volumeM3: 0.06, maxKg: 20, palletVolumeM3: 1.2 };
export const CONVEYOR_M_PER_MIN = 30;
export const KIT_BUFFER_CAPACITY = 7;

export const METHODS = {
  PALLET: "Full pallet from reserve",
  CARTON: "Full carton from pallet face",
  UNIT: "Loose units from carton flow",
  COIL: "Coils from the wire cage",
  KIT: "Finished kit from kit buffer",
  COMPONENT: "Kit component",
} as const;
export type Method = keyof typeof METHODS;

export const ORDER_STAGES = [
  "DRAFT", "CONFIRMED", "PENDING_ALLOCATION", "PARTIALLY_ALLOCATED", "ALLOCATED", "RELEASED", "AWAITING_REPLENISHMENT",
  "PICKING", "PARTIALLY_PICKED", "VAS", "PACKING", "READY_FOR_STAGING", "STAGED", "LOADING", "DISPATCHED",
  "PARTIALLY_DELIVERED", "DELIVERED", "CLOSED", "ON_HOLD", "CANCELLED",
] as const;
export type OrderStage = (typeof ORDER_STAGES)[number];

const STAGE_LABEL: Partial<Record<OrderStage, string>> = { RELEASED: "Released to wave", VAS: "VAS in progress" };
export const stageLabel = (stage: string) => STAGE_LABEL[stage as OrderStage] ?? words(stage);

/** The visual order journey. */
export const JOURNEY_STEPS = ["Confirmed", "Allocated", "Released", "Picked", "Packed", "Staged", "Loaded", "Dispatched", "Delivered", "Closed"] as const;

export const EDITABLE: string[] = ["DRAFT", "CONFIRMED", "PENDING_ALLOCATION", "PARTIALLY_ALLOCATED", "ALLOCATED"];
/** Still holding work: counted in pipelines and as open. */
export const OPEN_STAGES = ORDER_STAGES.filter((s) => !["DELIVERED", "CLOSED", "CANCELLED"].includes(s));

export interface Lines {
  CARTON: number;
  UNIT: number;
  COIL: number;
  PALLET: number;
  KIT: number;
}
export const noLines = (): Lines => ({ CARTON: 0, UNIT: 0, COIL: 0, PALLET: 0, KIT: 0 });

/** Picking labour from actual lines: carton/60 + flow/99 + wire/65, plus pallets and kits. */
export function labourHours(lines: Lines) {
  return (
    lines.CARTON / PICK_RATE.CARTON +
    lines.UNIT / PICK_RATE.UNIT +
    lines.COIL / PICK_RATE.COIL +
    (lines.PALLET * MINUTES.PALLET + lines.KIT * MINUTES.KIT_PICK) / 60
  );
}

/** Daily picking labour for a line count at the planning mix. 4,000 lines → 49.6 h. */
export function planningHours(totalLines: number) {
  const { mix } = PROFILE;
  return labourHours({ ...noLines(), CARTON: totalLines * mix.CARTON, UNIT: totalLines * mix.UNIT, COIL: totalLines * mix.COIL });
}

/** Window hours one person can work: the picking window less one staggered 15-minute break. */
export const productiveHours = (startHour: number, endHour: number) => Math.max(0, endHour - startHour - 0.25);

export function forecast(input: { remainingHours: number; workers: number; now: number; earliestStart: number; deadline: number }) {
  if (input.remainingHours <= 0) return { eta: null, lateMinutes: 0 };
  if (input.workers <= 0) return { eta: null, lateMinutes: Infinity };
  const eta = Math.max(input.now, input.earliestStart) + (input.remainingHours / input.workers) * 3_600_000;
  return { eta, lateMinutes: Math.max(0, Math.round((eta - input.deadline) / 60_000)) };
}

/** Packing check. A weight that is missing or unreliable never passes by itself. */
export function weightCheck(items: { quantity: number; unitWeightKg: number }[], tareKg: number, measuredKg: number, tolerancePct = PACK_TOLERANCE_PCT) {
  if (!items.length || items.some((i) => !(i.unitWeightKg > 0))) {
    return { result: "MANUAL" as const, expectedKg: null, deviationPct: null };
  }
  const expectedKg = items.reduce((sum, i) => sum + i.quantity * i.unitWeightKg, tareKg);
  const deviationPct = (Math.abs(measuredKg - expectedKg) / expectedKg) * 100;
  return { result: deviationPct <= tolerancePct + 1e-9 ? ("PASS" as const) : ("FAIL" as const), expectedKg, deviationPct };
}

export interface ReplenInput {
  onHandCartons: number;
  reservedCartons: number;
  incomingCartons: number;
  /** Released-wave demand not yet covered by stock in the location. */
  demandCartons: number;
  minCartons: number;
  maxCartons: number;
}

/** Whole cartons to move now; never beyond the lane, and nothing if a task is already bringing enough. */
export function replenishCartons(i: ReplenInput) {
  const free = i.onHandCartons - i.reservedCartons + i.incomingCartons;
  const needed = free <= i.minCartons || i.demandCartons > i.incomingCartons;
  if (!needed) return 0;
  return Math.max(0, i.maxCartons - i.onHandCartons - i.incomingCartons);
}

/** Higher is more urgent. Every term is shown to the supervisor. */
export function replenPriority(i: { interrupted: boolean; emergency: boolean; minutesToDeadline: number | null; velocity: string; hoursToEmpty: number | null }) {
  const terms: [string, number][] = [];
  if (i.interrupted) terms.push(["picking is waiting for this stock", 40]);
  if (i.emergency) terms.push(["raised as an emergency", 20]);
  if (i.minutesToDeadline !== null && i.minutesToDeadline < 240) terms.push([`departure in ${Math.max(0, Math.round(i.minutesToDeadline))} min`, 15]);
  if (i.hoursToEmpty !== null && i.hoursToEmpty < 2) terms.push(["runs out within 2 hours", 10]);
  terms.push([`velocity class ${i.velocity}`, i.velocity === "A" ? 10 : i.velocity === "B" ? 5 : 2]);
  return { score: Math.min(99, 10 + terms.reduce((s, [, n]) => s + n, 0)), rationale: terms.map(([t]) => t).join(", ") };
}

export const QC_RESULTS = {
  PASSED: "Passed",
  RECOUNT: "Recount required",
  REPACK: "Repacking required",
  DAMAGED: "Damaged",
  MISSING: "Missing item",
  LABEL: "Incorrect label",
  SUPERVISOR: "Supervisor review",
} as const;
export type QcResult = keyof typeof QC_RESULTS;

export const DEFECT_ORIGINS = ["Supplier-related", "Warehouse handling", "Picking", "Packing", "Transportation", "Unknown, under investigation"] as const;

export const SHIPMENT_STAGES = {
  SCHEDULED: "Scheduled",
  GATE_IN: "Gate check-in",
  WAITING: "Waiting",
  DOCK_ASSIGNED: "Dock assigned",
  DOCKED: "Docked",
  LOADING: "Loading",
  VERIFIED: "Final verification",
  SEALED: "Sealed",
  DOCUMENTED: "Documentation completed",
  IN_TRANSIT: "In transit",
  ARRIVED: "Arrived",
  DELIVERED: "Delivered",
} as const;
export type ShipmentStage = keyof typeof SHIPMENT_STAGES;
export const shipmentLabel = (s: string) => SHIPMENT_STAGES[s as ShipmentStage] ?? words(s);
export const DEPARTED_STAGES = ["IN_TRANSIT", "ARRIVED", "DELIVERED"];
