/**
 * Labour requirement and what-if calculations. These are aggregate capacity calculations, not a
 * discrete-event simulation: they give hours and head counts, never queue lengths or an OTIF figure.
 */
import { MINUTES, PICK_RATE, VEHICLE } from "../outbound";
import { FLEET } from "../../config/fleet";
import { OUTBOUND_STAGING, RESERVE_POSITIONS, LOADING_HOURS_STANDARD, OUTBOUND_PALLETS_Q4, OUTBOUND_TRUCKS_PER_DAY, STAGING_PEAK_Q4 } from "./capacity";

export interface Inputs {
  orders: number;
  linesPerOrder: number;
  multiplier: number;
  mixCarton: number;
  mixFlow: number;
  mixWire: number;
  rateCarton: number;
  rateFlow: number;
  rateWire: number;
  wave1Share: number;
  wave1Hours: number;
  wave2Hours: number;
  workforce: number;
  pickers: number;
  qcStaff: number;
  replenishers: number;
  packers: number;
  shiftHours: number;
  breakHours: number;
  absent: number;
  absenceRate: number;
  overtimeHours: number;
  qcMinutes: number;
  putawayMinutes: number;
  replenishMinutes: number;
  packMinutes: number;
  inboundPallets: number;
  replenishMoves: number;
  reachTrucks: number;
  spareTrucks: number;
  trucksDown: number;
  spareActivated: number;
  palletTrucks: number;
  conveyorHoursDown: number;
  fallbackFactor: number;
  equipmentDownHours: number;
  reservePositions: number;
  inventoryPallets: number;
  stagingPositions: number;
  rtvM2: number;
  rtvDailyM2: number;
  rtvCycleDays: number;
}

export const BASELINE: Inputs = {
  orders: 200, linesPerOrder: 20, multiplier: 1, mixCarton: 15, mixFlow: 60, mixWire: 25, rateCarton: PICK_RATE.CARTON, rateFlow: PICK_RATE.UNIT, rateWire: PICK_RATE.COIL,
  wave1Share: 30, wave1Hours: 2, wave2Hours: 3.5, workforce: 14, pickers: 10, qcStaff: 1, replenishers: 2, packers: 2, shiftHours: 9, breakHours: 0.75, absent: 0, absenceRate: 0, overtimeHours: 0,
  qcMinutes: 2, putawayMinutes: 2.9, replenishMinutes: MINUTES.REPLENISH_TRAVEL + MINUTES.REPLENISH_HANDLE, packMinutes: MINUTES.PACK_CARTON, inboundPallets: 40, replenishMoves: 60,
  reachTrucks: FLEET.reachTrucksActive, spareTrucks: FLEET.reachTrucks - FLEET.reachTrucksActive, trucksDown: 0, spareActivated: 0, palletTrucks: FLEET.electricPalletTrucks,
  conveyorHoursDown: 0, fallbackFactor: 60, equipmentDownHours: 0, reservePositions: RESERVE_POSITIONS, inventoryPallets: 310, stagingPositions: OUTBOUND_STAGING, rtvM2: 90, rtvDailyM2: 1.5, rtvCycleDays: 30,
};

export const INPUT_LABELS: Record<keyof Inputs, [string, string]> = {
  orders: ["Demand", "Orders per day"], linesPerOrder: ["Demand", "Lines per order"], multiplier: ["Demand", "Demand multiplier"], mixCarton: ["Demand", "Full-carton share, %"], mixFlow: ["Demand", "Carton-flow share, %"], mixWire: ["Demand", "Wire share, %"], wave1Share: ["Demand", "Wave 1 share, %"],
  workforce: ["Workforce", "Direct workforce"], pickers: ["Workforce", "Qualified pickers"], qcStaff: ["Workforce", "QC inspectors"], replenishers: ["Workforce", "Replenishment operators"], packers: ["Workforce", "Packing operators"], wave1Hours: ["Workforce", "Wave 1 picking, h"], wave2Hours: ["Workforce", "Wave 2 picking, h"], shiftHours: ["Workforce", "Shift duration, h"], breakHours: ["Workforce", "Breaks, h"], absent: ["Workforce", "People absent"], absenceRate: ["Workforce", "Absence rate, %"], overtimeHours: ["Workforce", "Overtime per person, h"],
  rateCarton: ["Productivity", "Full-carton lines per hour"], rateFlow: ["Productivity", "Carton-flow lines per hour"], rateWire: ["Productivity", "Wire lines per hour"], qcMinutes: ["Productivity", "QC minutes per pallet"], putawayMinutes: ["Productivity", "Put-away minutes per pallet"], replenishMinutes: ["Productivity", "Replenishment minutes per movement"], packMinutes: ["Productivity", "Packing minutes per order"], inboundPallets: ["Productivity", "Inbound pallets per day"], replenishMoves: ["Productivity", "Replenishment movements per day"],
  reachTrucks: ["Equipment", "Active reach trucks"], spareTrucks: ["Equipment", "Spare reach trucks"], trucksDown: ["Equipment", "Reach trucks failed"], spareActivated: ["Equipment", "Spares assigned"], palletTrucks: ["Equipment", "Pallet trucks"], conveyorHoursDown: ["Equipment", "Conveyor unavailable, h"], fallbackFactor: ["Equipment", "Manual fallback productivity, %"], equipmentDownHours: ["Equipment", "Other equipment downtime, h"],
  reservePositions: ["Capacity", "Reserve positions"], inventoryPallets: ["Capacity", "Stored pallets"], stagingPositions: ["Capacity", "Outbound staging positions"], rtvM2: ["Capacity", "Vendor-return area, m²"], rtvDailyM2: ["Capacity", "Returned goods per day, m²"], rtvCycleDays: ["Capacity", "Collection cycle, days"],
};

export interface Result {
  errors: string[];
  lines: number;
  hours: { carton: number; flow: number; wire: number; picking: number; qc: number; putaway: number; replenishment: number; packing: number; loading: number; total: number };
  waves: { name: string; hours: number; window: number; concurrent: number; pooled: number; byZone: number; available: number; finishes: number | null; late: boolean }[];
  availableHours: number;
  surplusHours: number;
  overtimeHours: number;
  present: number;
  backlogLines: number;
  reservePct: number;
  stagingPct: number;
  rtvPct: number;
  truckPct: number | null;
  risk: "Low" | "Raised" | "High";
  constraint: string;
  improvements: string[];
}

export function calculate(i: Inputs): Result {
  const errors: string[] = [];
  if (Math.abs(i.mixCarton + i.mixFlow + i.mixWire - 100) > 0.01) errors.push(`The picking mix adds to ${+(i.mixCarton + i.mixFlow + i.mixWire).toFixed(1)}%, not 100%.`);
  if (i.wave1Share < 0 || i.wave1Share > 100) errors.push("The wave 1 share must be between 0 and 100%.");
  for (const [k, v] of Object.entries(i)) if (!Number.isFinite(v) || v < 0) errors.push(`${INPUT_LABELS[k as keyof Inputs][1]} must be zero or more.`);
  if (!(i.rateCarton > 0 && i.rateFlow > 0 && i.rateWire > 0 && i.wave1Hours > 0 && i.wave2Hours > 0 && i.reservePositions > 0)) errors.push("Rates, wave durations and capacities must be above zero.");

  const lines = i.orders * i.linesPerOrder * i.multiplier;
  const safe = (n: number, d: number) => (d > 0 ? n / d : 0);
  // With the conveyor down, the carton-flow share of that time is worked at the fallback rate.
  const window = i.wave1Hours + i.wave2Hours;
  const conveyorFactor = 1 + Math.min(1, safe(i.conveyorHoursDown, window)) * (safe(100, i.fallbackFactor) - 1);
  const carton = safe((lines * i.mixCarton) / 100, i.rateCarton);
  const flow = safe((lines * i.mixFlow) / 100, i.rateFlow) * conveyorFactor;
  const wire = safe((lines * i.mixWire) / 100, i.rateWire);
  const picking = carton + flow + wire;
  const scale = i.multiplier * safe(i.orders * i.linesPerOrder, BASELINE.orders * BASELINE.linesPerOrder);
  const qc = (i.inboundPallets * i.qcMinutes) / 60;
  const putaway = (i.inboundPallets * i.putawayMinutes) / 60;
  const replenishment = (i.replenishMoves * scale * i.replenishMinutes) / 60;
  const packing = ((i.orders * i.multiplier * i.packMinutes) / 60) * conveyorFactor;
  const loading = LOADING_HOURS_STANDARD * scale;
  const outboundPallets = (OUTBOUND_PALLETS_Q4 / 1.3) * scale;
  const trucksNeeded = Math.ceil(outboundPallets / VEHICLE.maxPallets - 1e-9);
  const total = picking + qc + putaway + replenishment + packing + loading;

  const absent = i.absent + (i.workforce * i.absenceRate) / 100;
  const present = Math.max(0, i.workforce - absent);
  const pickers = Math.max(0, Math.min(i.pickers, i.pickers - absent * safe(i.pickers, i.workforce)));
  const net = Math.max(0, i.shiftHours - i.breakHours) + i.overtimeHours;
  const availableHours = present * net;

  const waves = [
    { name: "Wave 1", share: i.wave1Share / 100, window: i.wave1Hours },
    { name: "Wave 2", share: 1 - i.wave1Share / 100, window: i.wave2Hours },
  ].map((w) => {
    const zones = [carton, flow, wire].map((h) => safe(h * w.share, w.window));
    const concurrent = zones[0] + zones[1] + zones[2];
    const finishes = pickers > 0 ? (picking * w.share) / pickers : null;
    return { name: w.name, hours: picking * w.share, window: w.window, concurrent, pooled: Math.ceil(concurrent - 1e-9), byZone: zones.reduce((n, z) => n + Math.ceil(z - 1e-9), 0), available: pickers, finishes, late: finishes === null ? picking > 0 : finishes > w.window + 1e-9 };
  });

  const pickCapacity = pickers * (window + i.overtimeHours);
  const backlogLines = picking > pickCapacity && picking > 0 ? Math.round(lines * (1 - pickCapacity / picking)) : 0;
  const trucks = i.reachTrucks - Math.min(i.trucksDown, i.reachTrucks) + Math.min(i.spareActivated, i.spareTrucks, i.trucksDown);
  // Truck minutes: put-away travel and replenishment travel over the shift. Lifting time is not modelled.
  const truckHours = (i.inboundPallets * i.putawayMinutes + i.replenishMoves * scale * i.replenishMinutes) / 60;
  const truckCapacity = trucks * Math.max(0, i.shiftHours - i.breakHours - i.equipmentDownHours);
  const truckPct = truckCapacity > 0 ? (truckHours / truckCapacity) * 100 : null;
  const reservePct = (i.inventoryPallets / i.reservePositions) * 100;
  const stagingPct = safe((STAGING_PEAK_Q4 / 1.3) * scale, i.stagingPositions) * 100;
  const rtvPct = safe(i.rtvDailyM2 * i.rtvCycleDays, i.rtvM2) * 100;

  const loads: [string, number][] = [
    ["Wave picking labour", Math.max(...waves.map((w) => safe(w.concurrent, w.available || 0.0001)))],
    ["Total direct labour", safe(total, availableHours || 0.0001)],
    ["Reach trucks", (truckPct ?? (truckHours > 0 ? 999 : 0)) / 100],
    ["Reserve space", reservePct / 100],
    ["Outbound staging", stagingPct / 100],
    ["Outbound truck slots", trucksNeeded / OUTBOUND_TRUCKS_PER_DAY],
    ["Vendor-return area", rtvPct / 100],
  ];
  const worst = [...loads].sort((a, b) => b[1] - a[1])[0];
  const risk = waves.some((w) => w.late) || worst[1] > 1.1 ? "High" : worst[1] > 0.9 ? "Raised" : "Low";
  const improvements = [
    waves.some((w) => w.late) && `Add ${Math.max(...waves.map((w) => Math.ceil(w.concurrent - w.available)))} qualified pickers to the latest wave, or move lines to the other wave.`,
    total > availableHours && `Cover ${(total - availableHours).toFixed(1)} h with overtime or cross-trained staff.`,
    i.trucksDown > 0 && i.spareActivated < Math.min(i.trucksDown, i.spareTrucks) && "Assign the spare reach truck.",
    reservePct > 85 && "Plan the next reserve expansion phase; it is not built today.",
    rtvPct > 85 && "Shorten the vendor collection cycle.",
    stagingPct > 100 && "Stage by truck round: the lanes cannot hold the peak.",
    trucksNeeded > OUTBOUND_TRUCKS_PER_DAY && `Add a dispatch wave or door: ${trucksNeeded} trucks are needed and ${OUTBOUND_TRUCKS_PER_DAY} slots exist.`,
    (truckPct ?? 0) > 100 && "Reach-truck work exceeds the available truck hours.",
    i.conveyorHoursDown > 0 && "Agree the manual fallback and staff it before the wave starts.",
  ].filter(Boolean) as string[];

  return {
    errors, lines, hours: { carton, flow, wire, picking, qc, putaway, replenishment, packing, loading, total }, waves, availableHours, surplusHours: availableHours - total,
    overtimeHours: Math.max(0, total - present * Math.max(0, i.shiftHours - i.breakHours)), present, backlogLines, reservePct, stagingPct, rtvPct, truckPct, risk, constraint: `${worst[0]} at ${Math.round(Math.min(worst[1], 9.99) * 100)}% of capacity`, improvements,
  };
}

const with_ = (patch: Partial<Inputs>): Inputs => ({ ...BASELINE, ...patch });

export const PRESETS: Record<string, { label: string; about: string; inputs: Inputs }> = {
  A: { label: "A. Standard day", about: "4,000 lines, 14 direct staff, normal equipment.", inputs: with_({}) },
  B: { label: "B. Q4 peak", about: "5,200 lines, 18 direct staff.", inputs: with_({ multiplier: 1.3, workforce: 18, pickers: 13, packers: 3, inboundPallets: 52, inventoryPallets: 643 }) },
  C: { label: "C. Employee absence", about: "Two direct employees unavailable, standard demand.", inputs: with_({ absent: 2 }) },
  D: { label: "D. Conveyor interruption", about: "Two hours without the conveyor, manual fallback at 60% productivity.", inputs: with_({ conveyorHoursDown: 2 }) },
  E: { label: "E. Labour reallocation", about: "One cross-trained packer moves to picking.", inputs: with_({ packers: 1, pickers: 11 }) },
  F: { label: "F. Reach truck failure", about: "One active reach truck fails; spare not yet assigned.", inputs: with_({ trucksDown: 1 }) },
  "F+": { label: "F+. Failure with spare", about: "The same failure after the spare truck is assigned.", inputs: with_({ trucksDown: 1, spareActivated: 1 }) },
  G2: { label: "G. Expansion to 1,728", about: "Peak stock against phase 2 positions (not built).", inputs: with_({ inventoryPallets: 643, reservePositions: 1728 }) },
  G3: { label: "G. Expansion to 2,112", about: "Peak stock against phase 3 positions (not built).", inputs: with_({ inventoryPallets: 643, reservePositions: 2112 }) },
  H: { label: "H. Stress test", about: "6,000 lines with the peak workforce and existing equipment.", inputs: with_({ orders: 300, workforce: 18, pickers: 13, packers: 3, inboundPallets: 60, inventoryPallets: 643 }) },
};

/** Effect on both sides of moving one person between picking and packing. */
export function reallocation(inputs: Inputs) {
  const load = (r: Result, i: Inputs) => ({ picking: i.pickers ? Math.max(...r.waves.map((w) => w.concurrent)) / i.pickers : null, packing: i.packers ? r.hours.packing / (i.packers * (i.wave1Hours + i.wave2Hours)) : null });
  const before = load(calculate(inputs), inputs);
  const moved = { ...inputs, packers: Math.max(0, inputs.packers - 1), pickers: inputs.pickers + 1 };
  return { before, after: load(calculate(moved), moved), eligible: inputs.packers > 0 };
}
