/** Inbound lifecycles and the planning values taken from the warehouse documents. */

export const VISIT_STATUS = {
  UNVERIFIED: "Unverified",
  ARRIVED: "Arrived",
  WAITING: "Waiting",
  DOCK_ASSIGNED: "Dock assigned",
  DOCKED: "Docked",
  UNLOADING: "Unloading",
  DOCUMENTATION: "Documentation",
  DOCUMENTED: "Documentation completed",
  GATE_OUT: "Gate out",
  REJECTED: "Rejected",
} as const;
export type VisitStatus = keyof typeof VISIT_STATUS;

/** The path a verified vehicle follows. */
export const VISIT_PATH: VisitStatus[] = ["ARRIVED", "WAITING", "DOCK_ASSIGNED", "DOCKED", "UNLOADING", "DOCUMENTATION", "DOCUMENTED", "GATE_OUT"];

export const QC_OUTCOMES = {
  PASSED: "Passed",
  PARTIAL: "Partially accepted",
  FAILED: "Failed",
  INVESTIGATING: "Pending investigation",
  QUANTITY: "Quantity discrepancy",
  WRONG_SKU: "Incorrect SKU",
  PACKAGING: "Packaging damage",
} as const;
export type QcOutcome = keyof typeof QC_OUTCOMES;

export const QC_CHECKS = {
  sku: "Correct SKU",
  quantity: "Correct quantity",
  lot: "Correct lot",
  barcode: "Barcode readable",
  packaging: "Packaging intact",
  pallet: "Pallet intact",
  damage: "No visible product damage",
  identification: "Product identification confirmed",
} as const;
export type QcCheck = keyof typeof QC_CHECKS;

export const DEFECT_CATEGORIES = ["Crushed packaging", "Water damage", "Broken product", "Wrong SKU", "Quantity discrepancy", "Unreadable barcode", "Unstable pallet", "Other"] as const;

export const HOLD_STATUS = {
  OPEN: "On hold",
  INVESTIGATING: "Investigating",
  ESCALATED: "Escalated",
  REPACK: "Repacking required",
  DEFECTIVE: "Confirmed defective",
  RELEASED: "Released",
  RTV_PENDING: "Waiting for return to vendor",
} as const;
export type HoldStatus = keyof typeof HOLD_STATUS;

export const TASK_STATE = {
  OPEN: "Unassigned",
  ASSIGNED: "Assigned",
  ACCEPTED: "Accepted",
  IN_PROGRESS: "In progress",
  TRAVELLING: "Travelling",
  AWAITING_CONFIRMATION: "Awaiting confirmation",
  DONE: "Completed",
  EXCEPTION: "Blocked",
  CANCELLED: "Cancelled",
} as const;
export type TaskState = keyof typeof TASK_STATE;
export const ACTIVE_TASKS: TaskState[] = ["ASSIGNED", "ACCEPTED", "IN_PROGRESS", "TRAVELLING", "AWAITING_CONFIRMATION"];

/** Docks that receive goods. I3 is for returns (phase 5); O1-O3 dispatch (phase 4). */
export const INBOUND_DOCKS = ["I1", "I2"] as const;

export const INBOUND = {
  /** Arrival window: the 08:00-16:00 shift less the 06:00-09:00 truck ban. Vietnam time. */
  window: { from: "09:00", to: "16:00" },
  slotMinutes: 90,
  unloadPalletsPerHour: 18,
  containerPallets: 21,
  containerUnloadMinutes: 70,
  inspectMinutes: 2,
  putawayMinutes: 2.9,
  stagingPositions: 21,
  maxPalletHeightMm: 1350,
  holdHours: 24,
  quarantinePositions: 6,
  waitingLimitMinutes: 60,
  lateMinutes: 30,
} as const;

/** Minutes between two instants, or null while either is missing. */
export const minutesBetween = (from: Date | null | undefined, to: Date | null | undefined) =>
  from && to ? Math.round((to.getTime() - from.getTime()) / 60_000) : null;

export function duration(minutes: number | null) {
  if (minutes === null) return "–";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${(minutes / 1440).toFixed(1)} d`;
}

export const refNo = (prefix: string, id: number, width = 4) => `${prefix}-${String(id).padStart(width, "0")}`;
