/**
 * The shapes every analytics screen is computed from, and the time and labour arithmetic.
 * Two sources fill them: the application records and the synthetic history.
 */
import { MINUTES, PICK_RATE } from "../outbound";

export const HOUR = 3_600_000;

export type Source = "recorded" | "history";
export const SOURCES: Record<Source, { label: string; note: string }> = {
  recorded: { label: "Application records", note: "Transactions and tasks stored in this application. They are seeded demonstration data, not observations of a real warehouse." },
  history: { label: "Synthetic 12-month history", note: "Generated from a fixed random seed and kept in memory only. It is not evidence of real performance and is never written to the database." },
};

export const PROVENANCE = {
  recorded: "Recorded application transactions",
  synthetic: "Synthetic demonstration transactions",
  benchmark: "Documented design benchmark",
  calculated: "Calculated metric",
  assumption: "Planning assumption",
  estimated: "Estimated spatial data",
  scenario: "Scenario projection",
} as const;
export type Provenance = keyof typeof PROVENANCE;

export const STAGES = {
  unloading: "Unloading",
  qc: "Quality inspection",
  putaway: "Put-away",
  replenishment: "Replenishment",
  "pick-carton": "Full-carton picking",
  "pick-flow": "Carton-flow picking",
  "pick-wire": "Wire picking",
  packing: "Packing",
  kitting: "Kitting",
  "final-qc": "Final QC",
  staging: "Staging",
  loading: "Loading",
  returns: "Returns and quarantine",
  count: "Cycle counting",
  support: "Supporting work",
} as const;
export type Stage = keyof typeof STAGES;

export const DEPARTMENTS = { Inbound: ["unloading", "qc", "putaway"], Replenishment: ["replenishment"], Picking: ["pick-carton", "pick-flow", "pick-wire"], "Packing and VAS": ["packing", "kitting", "final-qc"], Outbound: ["staging", "loading"], Control: ["returns", "count", "support"] } as const;
export const departmentOf = (stage: Stage) => (Object.keys(DEPARTMENTS) as (keyof typeof DEPARTMENTS)[]).find((d) => (DEPARTMENTS[d] as readonly string[]).includes(stage))!;

/** Where each stage happens, as a zone of the digital twin. */
export const STAGE_ZONE: Record<Stage, string> = {
  unloading: "INBOUND", qc: "INBOUND", putaway: "RESERVE", replenishment: "AXIS", "pick-carton": "PICK", "pick-flow": "PICK", "pick-wire": "CAGE",
  packing: "PACK", kitting: "KIT", "final-qc": "PACK", staging: "OUTBOUND", loading: "OUTBOUND", returns: "RETURNS", count: "RESERVE", support: "AXIS",
};

/** Time categories, highest priority first: where two overlap, the earlier one keeps the time. */
export const CATEGORIES = {
  direct: "Direct processing",
  travel: "Necessary travel",
  support: "Supporting work",
  downtime: "Equipment downtime",
  "wait-equipment": "Waiting for equipment",
  "wait-inventory": "Waiting for inventory",
  training: "Training",
  break: "Authorised breaks",
  unclassified: "Unclassified",
} as const;
export type Category = keyof typeof CATEGORIES;
const PRIORITY = Object.keys(CATEGORIES) as Category[];

export interface Employee {
  code: string;
  name: string;
  role: string;
  primary: Stage;
  secondary: Stage[];
  equipment: string[];
  zone: string;
  /** In the rostered 14 or 18. Others are station-support accounts. */
  rostered: boolean;
  active: boolean;
}

export interface Shift { day: string; user: string; start: number; end: number }

export interface Activity {
  id: string;
  day: string;
  user: string;
  stage: Stage;
  category: Category;
  start: number;
  /** null while still open. */
  end: number | null;
  /** When the work was ready to be done. */
  queuedAt?: number;
  quantity: number;
  unit: "pallets" | "lines" | "cartons" | "kits" | "movements" | "counts" | null;
  ref: string;
  sku?: string;
  order?: string;
  equipment?: string;
  outcome: "Done" | "Open" | "Cancelled" | "Exception";
  reason?: string;
}

export interface OrderFact {
  id: string;
  day: string;
  lines: number;
  orderedAt: number;
  dueAt: number;
  pickedAt?: number;
  packedAt?: number;
  stagedAt?: number;
  dispatchedAt?: number;
  deliveredAt?: number;
  inFull: boolean;
}

export interface DayFact {
  day: string;
  /** Start of the day, epoch milliseconds. */
  at: number;
  reserveAvg: number | null;
  reservePeak: number | null;
  inboundStagingPeak: number | null;
  outboundStagingPeak: number | null;
  rtvM2: number | null;
  inboundPallets: number;
  outboundPallets: number;
  plannedOrders: number;
}

export interface EquipmentFact { code: string; type: string; spare: boolean }
export interface Downtime { equipment: string; category: "FAILURE" | "PLANNED" | "CHARGING"; start: number; end: number | null; reason: string; tasks: number; orders: number }
export interface QualityFact { day: string; at: number; kind: "inspection" | "defect" | "return" | "count" | "shortage"; quantity: number; bad: number; attributable: "supplier" | "warehouse" | "customer" | null; ref: string; sku?: string }

export interface Facts {
  source: Source;
  now: number;
  employees: Employee[];
  shifts: Shift[];
  activities: Activity[];
  orders: OrderFact[];
  days: DayFact[];
  equipment: EquipmentFact[];
  downtime: Downtime[];
  quality: QualityFact[];
  /** Tasks created and not yet started, per stage, as of now. */
  queued?: Partial<Record<Stage, number>>;
}

// ───────────── Intervals ─────────────

export type Span = { start: number; end: number; category: Category };

/** Time per category inside the windows, never counting a moment twice. The rest is unclassified. */
export function timeByCategory(windows: { start: number; end: number }[], spans: Span[]): Record<Category, number> {
  const out = Object.fromEntries(PRIORITY.map((c) => [c, 0])) as Record<Category, number>;
  // Windows are merged first so that two overlapping shifts are not counted twice either.
  const merged: { start: number; end: number }[] = [];
  for (const w of [...windows].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
    else if (w.end > w.start) merged.push({ ...w });
  }
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let from = 0;
  for (const w of merged) {
    while (from < sorted.length && sorted[from].end <= w.start) from++;
    const inside: Span[] = [];
    for (let i = from; i < sorted.length && sorted[i].start < w.end; i++) {
      const s = sorted[i];
      if (s.end > w.start) inside.push({ start: Math.max(s.start, w.start), end: Math.min(s.end, w.end), category: s.category });
    }
    const edges = [...new Set([w.start, w.end, ...inside.flatMap((s) => [s.start, s.end])])].sort((a, b) => a - b);
    for (let i = 1; i < edges.length; i++) {
      const a = edges[i - 1];
      const b = edges[i];
      let best: Category = "unclassified";
      for (const s of inside) if (s.start <= a && s.end >= b && PRIORITY.indexOf(s.category) < PRIORITY.indexOf(best)) best = s.category;
      out[best] += b - a;
    }
  }
  return out;
}

const ratio = (n: number, d: number) => (d > 0 ? (n / d) * 100 : null);

/**
 * Net eligible scheduled time = scheduled − authorised breaks − training.
 * Direct utilisation = direct / net. Operational = (direct + travel + support) / net.
 */
export function utilisation(t: Record<Category, number>) {
  const scheduled = PRIORITY.reduce((n, c) => n + t[c], 0);
  const net = scheduled - t.break - t.training;
  return {
    scheduled,
    net,
    direct: ratio(t.direct, net),
    operational: ratio(t.direct + t.travel + t.support, net),
    waiting: ratio(t["wait-inventory"] + t["wait-equipment"] + t.downtime, net),
    travel: ratio(t.travel, net),
    coverage: ratio(scheduled - t.unclassified, scheduled),
  };
}

// ───────────── Benchmarks and productivity ─────────────

export interface Standard { minutesPerUnit: number; basis: "benchmark" | "assumption"; text: string }

/**
 * Person-minutes per unit. The unloading rate belongs to a dock with its two-person crew, so one
 * pallet is two person-slots of 1/18 hour. A stage without a figure has no entry: none is invented.
 */
export const STANDARDS: Partial<Record<Stage, Standard>> = {
  unloading: { minutesPerUnit: (60 / 18) * 2, basis: "benchmark", text: "18 pallets per active dock hour with a two-person crew" },
  qc: { minutesPerUnit: 2, basis: "benchmark", text: "About 2 minutes per pallet" },
  putaway: { minutesPerUnit: 2.9, basis: "benchmark", text: "About 2.9 minutes per pallet" },
  "pick-carton": { minutesPerUnit: 60 / PICK_RATE.CARTON, basis: "benchmark", text: `${PICK_RATE.CARTON} lines per labour hour` },
  "pick-flow": { minutesPerUnit: 60 / PICK_RATE.UNIT, basis: "benchmark", text: `${PICK_RATE.UNIT} lines per labour hour` },
  "pick-wire": { minutesPerUnit: 60 / PICK_RATE.COIL, basis: "benchmark", text: `${PICK_RATE.COIL} lines per labour hour` },
  packing: { minutesPerUnit: MINUTES.PACK_CARTON, basis: "assumption", text: `${MINUTES.PACK_CARTON} minutes per carton (planning value)` },
};
/** The replenishment figure is the truck's travel cycle, not the whole labour time, so it is only compared with travel. */
export const REPLENISH_TRAVEL_MIN = MINUTES.REPLENISH_TRAVEL;

const hoursOf = (a: Activity) => (a.end === null ? 0 : Math.max(0, a.end - a.start) / HOUR);
const counted = (a: Activity) => a.category === "direct" && a.outcome === "Done" && a.end !== null && a.end > a.start;

export interface StageOutput { stage: Stage; quantity: number; unit: string; hours: number; perHour: number | null; samples: number; efficiency: number | null }

/** Output per direct labour hour, one stage at a time: unlike units are never added together. */
export function productivity(activities: Activity[]): StageOutput[] {
  return (Object.keys(STAGES) as Stage[]).flatMap((stage) => {
    const mine = activities.filter((a) => a.stage === stage && counted(a) && a.quantity > 0);
    if (!mine.length) return [];
    const quantity = mine.reduce((n, a) => n + a.quantity, 0);
    const hours = mine.reduce((n, a) => n + hoursOf(a), 0);
    const s = STANDARDS[stage];
    return [{ stage, quantity, unit: mine[0].unit ?? "", hours, perHour: hours ? quantity / hours : null, samples: mine.length, efficiency: s && hours ? ((quantity * s.minutesPerUnit) / 60 / hours) * 100 : null }];
  });
}

/** Standard hours earned ÷ actual direct hours on comparable work, across stages that have a standard. */
export function performanceEfficiency(activities: Activity[]) {
  let earned = 0;
  let actual = 0;
  let samples = 0;
  for (const a of activities) {
    const s = STANDARDS[a.stage];
    if (!s || !counted(a) || a.quantity <= 0) continue;
    earned += (a.quantity * s.minutesPerUnit) / 60;
    actual += hoursOf(a);
    samples++;
  }
  return { earned, actual, samples, value: actual > 0 ? (earned / actual) * 100 : null };
}

export const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

/** Linear interpolation between the closest ranks. */
export function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const at = (s.length - 1) * (p / 100);
  const low = Math.floor(at);
  return s[low] + (s[Math.min(low + 1, s.length - 1)] - s[low]) * (at - low);
}
