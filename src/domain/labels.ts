/** Screen wording for stored codes. */

/** AWAITING_PUTAWAY → "Awaiting putaway". */
export function words(code: string) {
  const text = code.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type Tone = "info" | "success" | "warning" | "danger" | "special" | "neutral";

export const STATUS_TONE: Record<string, Tone> = {
  AVAILABLE: "success",
  ALLOCATED: "info",
  PICKED: "info",
  PACKING: "info",
  STAGED: "info",
  LOADED: "info",
  IN_TRANSIT: "info",
  AWAITING_PUTAWAY: "warning",
  AWAITING_STAGING: "warning",
  AWAITING_INSPECTION: "warning",
  HOLD: "danger",
  RTV: "special",
};

/** Tone for any status or classification wording shown in a table. */
const WORD_TONE: Record<string, Tone> = {
  Available: "success", "In stock": "success", Verified: "success", Active: "success", Completed: "success",
  Allocated: "info", Staged: "info", Loaded: "info", Picked: "info", Packing: "info", "In transit": "info", Occupied: "info",
  "Awaiting putaway": "warning", "Awaiting inspection": "warning", "Awaiting QC": "warning", Reserved: "info",  "Awaiting staging": "warning", "Low stock": "warning",
  "Partially occupied": "warning", Unverified: "warning", Synthetic: "warning", Overstock: "warning", Reversal: "danger",
  Hold: "danger", "Out of stock": "danger", Damaged: "danger", Blocked: "danger", Quarantined: "danger",
  "Under maintenance": "neutral", Empty: "neutral", Discontinued: "neutral", Rtv: "special", RTV: "special",
  // Docks, vehicles, inspection, put-away and quarantine.
  Maintenance: "neutral", "Awaiting vehicle": "warning", Docking: "info", Unloading: "info", Documentation: "info", Delayed: "danger",
  Unverified_: "danger", Arrived: "info", Waiting: "warning", "Dock assigned": "info", Docked: "info", "Documentation completed": "success",
  "Gate out": "neutral", Rejected: "danger", Passed: "success", "Partially accepted": "warning", Failed: "danger", "Pending investigation": "warning",
  "Quantity discrepancy": "warning", "Incorrect SKU": "danger", "Packaging damage": "warning", Pending: "warning", "In progress": "info",
  Unassigned: "warning", Assigned: "info", Accepted: "info", Travelling: "info", "Awaiting confirmation": "warning", Cancelled: "neutral",
  "On hold": "danger", Investigating: "warning", Escalated: "danger", "Repacking required": "warning", "Confirmed defective": "danger",
  Released: "success", "Waiting for return to vendor": "special", Expected: "info", Booked: "info", "Not received": "neutral",
};

export const toneFor = (word: string): Tone => WORD_TONE[word] ?? "neutral";
