/**
 * Planning values, code lists and pure calculations for returns, quarantine, RTV, counting and
 * equipment. Values come from the warehouse documents (knowledge base §10–§11) or are
 * demonstration assumptions (ASSUMPTIONS.md A-38 on).
 */
export const RETURN_TYPES = {
  REJECTION: "Refused at delivery",
  PARTIAL_REJECTION: "Partly refused at delivery",
  AFTER_DELIVERY: "Returned after delivery",
  WRONG_PRODUCT: "Incorrect product delivered",
  EXCESS: "Excess quantity delivered",
  PACKAGING: "Damaged packaging",
  DEFECTIVE: "Defective product",
  COMMERCIAL: "Approved commercial return",
} as const;
export type ReturnType_ = keyof typeof RETURN_TYPES;

export const RETURN_STAGES = {
  REQUESTED: "Requested",
  PENDING_APPROVAL: "Pending approval",
  APPROVED: "Approved",
  AWAITING_COLLECTION: "Awaiting collection",
  IN_TRANSIT: "In return transit",
  AT_GATE: "Arrived at gate",
  RECEIVED: "Received at I3",
  AWAITING_INSPECTION: "Awaiting inspection",
  INSPECTING: "Under inspection",
  DISPOSITION: "Disposition assigned",
  AWAITING_RESOLUTION: "Awaiting resolution",
  PARTIALLY_RESOLVED: "Partially resolved",
  CLOSED: "Closed",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
} as const;
export type ReturnStage = keyof typeof RETURN_STAGES;
export const RETURN_DONE: string[] = ["CLOSED", "REJECTED", "CANCELLED"];

export const INSPECTION_CHECKS = {
  product: "Correct product",
  quantity: "Correct quantity",
  identification: "Product identification legible",
  packaging: "Packaging intact",
  damage: "No visible damage",
  components: "No missing components",
  condition: "Product condition acceptable",
  assessment: "Required quality assessment completed",
  evidence: "Supporting evidence attached",
} as const;

export const DISPOSITIONS = {
  RESELLABLE: "Resellable: put away",
  REPACK: "Repacking required",
  ASSESS: "Pending technical assessment",
  SUPPLIER_DEFECT: "Supplier defect: RMA and RTV",
  INTERNAL_DAMAGE: "Internal or transport damage: claim",
  SCRAP: "Non-recoverable: request disposal",
} as const;
export type Disposition = keyof typeof DISPOSITIONS;

export const DEFECT_SOURCES = {
  SUPPLIER_INBOUND: "Supplier-related inbound defect",
  INBOUND_HANDLING: "Inbound handling damage",
  WAREHOUSE: "Internal warehouse damage",
  PICKING: "Picking damage",
  PACKING: "Packing damage",
  FINAL_QC: "Final QC failure",
  TRANSPORT: "Transportation damage",
  CUSTOMER_RETURN: "Customer return",
  CUSTOMER_ERROR: "Customer ordering error",
  UNKNOWN: "Unknown or under investigation",
} as const;
export type DefectSource = keyof typeof DEFECT_SOURCES;
export const SUPPLIER_SOURCES: string[] = ["SUPPLIER_INBOUND"];

export const HOLD_ORIGINS = {
  RECEIVING: "Inbound receiving",
  INBOUND_QC: "Inbound QC",
  STORAGE: "Reserve storage",
  REPLENISHMENT: "Replenishment",
  PICKING: "Picking",
  PACKING: "Packing",
  FINAL_QC: "Final QC",
  CUSTOMER_RETURN: "Customer return",
  CYCLE_COUNT: "Cycle counting",
  OTHER: "Other investigation",
} as const;
export type HoldOrigin = keyof typeof HOLD_ORIGINS;

export const QUARANTINE = { areaM2: 20, positions: 6, targetHours: 24, thresholds: [12, 20, 24] as const };

export function holdAge(openedAt: Date, now: Date, thresholds: readonly number[] = QUARANTINE.thresholds) {
  const hours = Math.max(0, (now.getTime() - openedAt.getTime()) / 3_600_000);
  const [monitor, urgent, overdue] = thresholds;
  const band = hours > overdue ? "OVERDUE" : hours >= urgent ? "URGENT" : hours >= monitor ? "MONITOR" : "NORMAL";
  return { hours, band: band as "NORMAL" | "MONITOR" | "URGENT" | "OVERDUE", remaining: overdue - hours };
}

export const RTV = { areaM2: 90, m2PerPallet: 2.4, warnPct: 80, collectionDays: 30, lane: 1, dock: "DOCK-O1" };
/** Q4 outbound pallet equivalents a day and the base defect rate, from the reference design. */
export const RTV_PLAN = { outboundPallets: 33.6, defectPct: 3, days: 30, m2PerPallet: RTV.m2PerPallet, areaM2: RTV.areaM2 };
export type RtvPlan = typeof RTV_PLAN;

export function rtvCapacity(p: RtvPlan, warnPct = RTV.warnPct) {
  const perDay = (p.outboundPallets * p.defectPct) / 100;
  const pallets = perDay * p.days;
  const requiredM2 = pallets * p.m2PerPallet;
  const utilisationPct = p.areaM2 > 0 ? (requiredM2 / p.areaM2) * 100 : 0;
  const perDayM2 = perDay * p.m2PerPallet;
  return {
    perDay,
    pallets,
    requiredM2,
    utilisationPct,
    shortageM2: Math.max(0, requiredM2 - p.areaM2),
    /** Longest interval that stays at or below the warning threshold, without early collections. */
    recommendedDays: perDayM2 > 0 ? Math.floor((p.areaM2 * warnPct) / 100 / perDayM2) : null,
    reductionM2: Math.max(0, requiredM2 - (p.areaM2 * warnPct) / 100),
    capacityPallets: Math.floor(p.areaM2 / p.m2PerPallet),
  };
}

export const RTV_SCENARIOS: [string, string, Partial<RtvPlan>][] = [
  ["A", "3% defects, 30-day collection", { defectPct: 3, days: 30 }],
  ["B", "5% defects, 30-day collection", { defectPct: 5, days: 30 }],
  ["C", "3% defects, 15-day collection", { defectPct: 3, days: 15 }],
  ["D", "5% defects, 15-day collection", { defectPct: 5, days: 15 }],
];

export const CLAIM_STATUS = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  AWAITING_RESPONSE: "Awaiting supplier response",
  APPROVED: "Approved",
  PARTIALLY_APPROVED: "Partially approved",
  REJECTED: "Rejected",
  AWAITING_COLLECTION: "Awaiting collection",
  COLLECTED: "Collected",
  AWAITING_CREDIT: "Awaiting credit",
  AWAITING_REPLACEMENT: "Awaiting replacement",
  PARTIALLY_RESOLVED: "Partially resolved",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
} as const;
export type ClaimStatus = keyof typeof CLAIM_STATUS;

/** Demonstration policy, not a confirmed warehouse rule. */
export const COUNT_DAYS = { A: 7, B: 30, C: 91 } as const;
export const COUNT_TYPES = { ABC: "ABC cycle count", LOCATION: "Location", SKU: "Product", LPN: "Licence plate", RANDOM: "Random", EXCEPTION: "Exception-triggered", SUPERVISOR: "Supervisor-initiated" } as const;
export type CountType = keyof typeof COUNT_TYPES;
export const COUNT_STAGES = { PLANNED: "Planned", RELEASED: "Released", COUNTING: "Counting", SUBMITTED: "Variance to investigate", RECOUNT: "Recount requested", CLOSED: "Completed", CANCELLED: "Cancelled" } as const;
export const COUNT_OPEN: string[] = ["PLANNED", "RELEASED", "COUNTING", "SUBMITTED"];

export function variance(system: number, counted: number, unitCostVnd: number | null) {
  const quantity = counted - system;
  return {
    quantity,
    valueVnd: unitCostVnd === null ? null : quantity * unitCostVnd,
    /** null when nothing was expected: a percentage of zero is not defined. */
    pct: system === 0 ? null : (Math.abs(quantity) / system) * 100,
  };
}

export const ADJUSTMENT_TYPES = {
  COUNT_GAIN: "Count gain",
  COUNT_LOSS: "Count loss",
  DAMAGE: "Confirmed damage",
  TRANSACTION: "Incorrect transaction correction",
  UOM: "Unit-of-measure correction",
  LOCATION: "Location correction",
  WRITE_OFF: "Authorised write-off",
} as const;
export type AdjustmentType = keyof typeof ADJUSTMENT_TYPES;
export const ADJUSTMENT_STATUS = {
  DRAFT: "Draft", PENDING_INVESTIGATION: "Pending investigation", PENDING_RECOUNT: "Pending recount",
  PENDING_APPROVAL: "Pending approval", APPROVED: "Approved", REJECTED: "Rejected", POSTED: "Posted", REVERSED: "Reversed",
} as const;

export const EXCEPTION_STATUS = {
  OPEN: "Open", ASSIGNED: "Assigned", INVESTIGATING: "Investigating", AWAITING_ACTION: "Awaiting action",
  AWAITING_EXTERNAL: "Awaiting external response", RESOLVED: "Resolved", VERIFIED: "Verified", CLOSED: "Closed", REOPENED: "Reopened",
} as const;
export type ExceptionStatus = keyof typeof EXCEPTION_STATUS;
export const EXCEPTION_ACTIVE: string[] = ["OPEN", "ASSIGNED", "INVESTIGATING", "AWAITING_ACTION", "AWAITING_EXTERNAL", "REOPENED"];
/** Hours to the expected resolution, by severity. Configurable demonstration rule. */
export const SLA_HOURS = { critical: 4, high: 8, warning: 24 } as const;

export const EQUIPMENT_STATUS = ["Available", "Assigned", "Operating", "Idle", "Charging", "Paused", "Fault", "Maintenance", "Offline"] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUS)[number];
export const UNAVAILABLE: string[] = ["Charging", "Fault", "Maintenance", "Offline", "Not in fleet"];
/** Demonstration intervals in days; the documents give no manufacturer intervals. */
export const MAINTENANCE_DAYS: Record<string, number> = { "Reach truck": 90, "Electric low-level truck": 90, "Electric pallet jack": 90, "Telescopic conveyor": 60, "Pick-and-pass conveyor": 30, "Pick-to-light": 90, "Packing scale": 30, "QC scale": 30, "Label printer": 60, "Barcode scanner": 180 };

export const COMMAND_STATUS = ["CREATED", "SUBMITTED", "ACKNOWLEDGED", "EXECUTING", "COMPLETED", "FAILED", "TIMED_OUT", "CANCELLED"] as const;
export const WCS_LABEL = "Simulated WCS — No physical equipment connected";

export interface DowntimeSpan {
  category: string;
  startedAt: Date;
  endedAt: Date | null;
}

const HOUR = 3_600_000;
/** Scheduled time is the working day of 8 hours; only the part of a span inside the period counts. */
export function equipmentMetrics(input: { from: Date; to: Date; scheduledHours: number; operatingHours: number; spans: DowntimeSpan[] }) {
  const clip = (s: DowntimeSpan) => Math.max(0, Math.min(s.endedAt?.getTime() ?? input.to.getTime(), input.to.getTime()) - Math.max(s.startedAt.getTime(), input.from.getTime())) / HOUR;
  const sum = (category: string) => input.spans.filter((s) => s.category === category).reduce((n, s) => n + clip(s), 0);
  const planned = sum("PLANNED");
  const failure = sum("FAILURE");
  const charging = sum("CHARGING");
  const unavailable = planned + failure + charging;
  const available = Math.max(0, input.scheduledHours - unavailable);
  const failures = input.spans.filter((s) => s.category === "FAILURE" && clip(s) > 0);
  const repaired = failures.filter((s) => s.endedAt);
  return {
    plannedHours: planned,
    failureHours: failure,
    chargingHours: charging,
    downtimeHours: unavailable,
    availabilityPct: input.scheduledHours > 0 ? (available / input.scheduledHours) * 100 : null,
    utilisationPct: available > 0 && input.operatingHours > 0 ? Math.min(100, (input.operatingHours / available) * 100) : null,
    mtbfHours: failures.length && input.operatingHours > 0 ? input.operatingHours / failures.length : null,
    mttrHours: repaired.length ? repaired.reduce((n, s) => n + (s.endedAt!.getTime() - s.startedAt.getTime()) / HOUR, 0) / repaired.length : null,
  };
}

/** Demonstration order profiles. Line totals for Q4 and Stress follow the provisional 20 lines an order. */
export const DEMO_PROFILES = {
  QUICK: { label: "Quick Demo", orders: 40, lines: 800, inferred: false },
  STANDARD: { label: "Standard Day", orders: 200, lines: 4000, inferred: false },
  PEAK: { label: "Q4 Peak Day", orders: 260, lines: 5200, inferred: true },
  STRESS: { label: "Stress Test", orders: 300, lines: 6000, inferred: true },
} as const;
export type DemoProfile = keyof typeof DEMO_PROFILES;

export const STAFFING = { STANDARD: 14, Q4: 18 } as const;
export type StaffProfile = keyof typeof STAFFING;
/** On shift per role and profile (knowledge base §12.2, pick block). */
export const ROSTER: Record<StaffProfile, Record<string, number>> = {
  STANDARD: { PICKER: 10, PACKING_VAS_OPERATOR: 2, DISPATCH_OFFICER: 1, FORKLIFT_OPERATOR: 1 },
  Q4: { PICKER: 13, PACKING_VAS_OPERATOR: 3, DISPATCH_OFFICER: 1, FORKLIFT_OPERATOR: 1 },
};

/** The outbound day, shared by waves, replenishment, staffing, analytics and simulations. Hours, Vietnam time. */
export const SCHEDULE = {
  cutOffHour: 15,
  wave1: { pickStart: 7, pickEnd: 9, loadStart: 9, departBy: 11.5 },
  wave2: { pickStart: 9.5, pickEnd: 13, loadStart: 13.5, departBy: 16 },
  mainRefill: 16,
};
export const SCHEDULE_BLOCKS = [
  { code: "REFILL-A", label: "Top-up refill", startTime: "06:00", endTime: "07:00", kind: "REFILL" },
  { code: "PICK-1", label: "Wave 1 picking", startTime: "07:00", endTime: "09:00", kind: "PICK" },
  { code: "WAVE-1", label: "Wave 1 loading", startTime: "09:00", endTime: "11:30", kind: "LOAD" },
  { code: "PICK-2", label: "Wave 2 picking", startTime: "09:30", endTime: "13:00", kind: "PICK" },
  { code: "REFILL-B", label: "Refill between waves", startTime: "11:30", endTime: "13:30", kind: "REFILL" },
  { code: "WAVE-2", label: "Wave 2 loading", startTime: "13:30", endTime: "16:00", kind: "LOAD" },
  { code: "REFILL-C", label: "Main refill", startTime: "16:00", endTime: "17:00", kind: "REFILL" },
  { code: "PACK", label: "Packing and VAS", startTime: "07:30", endTime: "14:50", kind: "PACK" },
] as const;
