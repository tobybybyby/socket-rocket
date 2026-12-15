/** Groups recorded actions and movements into the event types replay can filter and mark. */

export const EVENT_CATEGORIES = {
  vehicles: { label: "Vehicle arrivals and departures", colour: "#1d4ed8" },
  docks: { label: "Dock assignments", colour: "#0ea5e9" },
  receiving: { label: "Receiving", colour: "#2563eb" },
  qc: { label: "Quality control", colour: "#0d9488" },
  putaway: { label: "Put-away", colour: "#16a34a" },
  replenishment: { label: "Replenishment", colour: "#e07b24" },
  picking: { label: "Picking", colour: "#65a30d" },
  packing: { label: "Packing and VAS", colour: "#7c3aed" },
  staging: { label: "Staging and loading", colour: "#db2777" },
  dispatch: { label: "Dispatch", colour: "#dc2626" },
  returns: { label: "Returns, quarantine and RTV", colour: "#64748b" },
  faults: { label: "Equipment faults and downtime", colour: "#b45309" },
  exceptions: { label: "Exceptions and shortages", colour: "#991b1b" },
  adjustments: { label: "Counts and adjustments", colour: "#a16207" },
} as const;
export type EventCategory = keyof typeof EVENT_CATEGORIES;

// Order matters: the first pattern that matches wins.
const RULES: [RegExp, EventCategory][] = [
  [/SHORTAGE|EXCEPTION/, "exceptions"],
  [/RTV|RETURN_(?!TO_SERVICE)|^CLAIM|QUARANTINE|^HOLD|DISPOSAL/, "returns"],
  [/EQUIPMENT|CONVEYOR|WCS|WORK_ORDER|RETURN_TO_SERVICE/, "faults"],
  [/^GATE|^ARRIVED|GATE_OUT/, "vehicles"],
  [/DOCK/, "docks"],
  [/UNLOAD|^RECEIVE|^RECEIPT|^DOCUMENTS/, "receiving"],
  [/^QC/, "qc"],
  [/PUTAWAY/, "putaway"],
  [/REPLEN|REFILL/, "replenishment"],
  [/PICK/, "picking"],
  [/PACK|^KIT|FINAL_QC/, "packing"],
  [/STAGE|LOAD|^SEAL/, "staging"],
  [/DISPATCH|^SHIP|^POD/, "dispatch"],
  [/COUNT|ADJUST|REVERSAL|STATUS_CHANGE/, "adjustments"],
];

/** Null for actions that are not warehouse events, such as planning and master-data edits. */
export const categoryOf = (action: string): EventCategory | null => RULES.find(([pattern]) => pattern.test(action))?.[1] ?? null;
