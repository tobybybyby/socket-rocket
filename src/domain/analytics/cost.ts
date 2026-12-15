/**
 * Warehouse operating cost in VND. A component is priced only when its rate has been entered;
 * a missing rate leaves the total marked partial, it is never read as zero.
 */
import { HOUR, type Facts } from "./core";
import { equipmentStats, filterActivities, type Filter } from "./metrics";

export const COST_STATUS = { VERIFIED: "Verified cost", ASSUMED: "Assumed cost", SYNTHETIC: "Synthetic demonstration cost", MISSING: "Missing cost" } as const;
export type CostStatus = keyof typeof COST_STATUS;

export const COST_PARAMETERS = {
  labourPicker: ["Labour rate, pickers", "VND per hour", 48_000],
  labourPacker: ["Labour rate, packing and VAS", "VND per hour", 46_000],
  labourDriver: ["Labour rate, forklift operators", "VND per hour", 55_000],
  labourDispatch: ["Labour rate, dispatch", "VND per hour", 52_000],
  labourOther: ["Labour rate, other direct staff", "VND per hour", 45_000],
  overtimeFactor: ["Overtime rate", "% of normal", 150],
  reachTruckHour: ["Reach truck operating cost, electricity and wear", "VND per hour", 60_000],
  palletTruckHour: ["Pallet truck operating cost", "VND per hour", 18_000],
  maintenanceFailure: ["Repair cost per equipment failure", "VND each", 850_000],
  cartonPack: ["Packaging per carton", "VND each", 9_500],
  labelUnit: ["Label", "VND each", 350],
  repack: ["Repacking material per returned line", "VND each", 7_000],
  holdingRate: ["Inventory holding rate", "% per year", 18],
  palletValue: ["Average value of a stored pallet", "VND", null],
  damagePallet: ["Write-off per damaged handling unit", "VND each", 2_400_000],
  cogsPeriod: ["Cost of goods sold per year", "VND", null],
} as const;
export type CostKey = keyof typeof COST_PARAMETERS;
export type Rates = Partial<Record<CostKey, { value: number; status: CostStatus }>>;

const ROLE_RATE: Record<string, CostKey> = { PICKER: "labourPicker", PACKING_VAS_OPERATOR: "labourPacker", FORKLIFT_OPERATOR: "labourDriver", DISPATCH_OFFICER: "labourDispatch" };

export function costs(facts: Facts, f: Filter, rates: Rates) {
  const activities = filterActivities(facts, f);
  const roles = new Map(facts.employees.map((e) => [e.code, e.role]));
  const rate = (k: CostKey) => rates[k]?.value;
  const missing = new Set<string>();
  const lines: { component: string; group: string; amount: number; basis: string; status: CostStatus }[] = [];
  const add = (component: string, group: string, quantity: number, key: CostKey, basis: string) => {
    const r = rate(key);
    if (r === undefined) {
      if (quantity > 0) missing.add(COST_PARAMETERS[key][0]);
      return;
    }
    const amount = quantity * r;
    if (amount > 0) lines.push({ component, group, amount, basis: `${basis} × ${r.toLocaleString("en-US")} ₫`, status: rates[key]!.status });
  };
  // Paid labour is the scheduled time, split over departments by what was recorded.
  const hours = new Map<string, number>();
  for (const a of activities) {
    if (a.end === null || a.category === "break") continue;
    const key = `${a.stage}|${roles.get(a.user) ?? ""}|${a.category === "direct" ? "work" : "delay"}`;
    hours.set(key, (hours.get(key) ?? 0) + (a.end - a.start) / HOUR);
  }
  for (const [key, h] of hours) {
    const [stage, role, kind] = key.split("|");
    add(kind === "work" ? "Direct labour" : "Labour waiting or supporting", stage, h, ROLE_RATE[role] ?? "labourOther", `${h.toFixed(1)} h`);
  }
  for (const e of equipmentStats(facts, f)) {
    const key: CostKey | null = e.type === "Reach truck" ? "reachTruckHour" : /pallet/i.test(e.type) ? "palletTruckHour" : null;
    if (key && e.active > 0) add("Equipment operation", "equipment", e.active, key, `${e.code}: ${e.active.toFixed(1)} h`);
  }
  const failures = facts.downtime.filter((d) => d.category === "FAILURE" && d.start >= f.start && d.start < f.end).length;
  add("Equipment repair", "maintenance", failures, "maintenanceFailure", `${failures} failures`);
  const shipped = facts.orders.filter((o) => o.dispatchedAt !== undefined && o.dispatchedAt >= f.start && o.dispatchedAt < f.end);
  const pickedLines = activities.filter((a) => a.stage.startsWith("pick") && a.category === "direct").reduce((n, a) => n + a.quantity, 0);
  add("Carton packaging", "packing", shipped.length, "cartonPack", `${shipped.length} cartons (one per order)`);
  add("Labels", "packing", shipped.length, "labelUnit", `${shipped.length} labels`);
  const returned = facts.quality.filter((q) => q.kind === "return" && q.at >= f.start && q.at < f.end).reduce((n, q) => n + q.quantity, 0);
  add("Repacking returns", "returns", returned, "repack", `${returned} lines`);
  const damaged = facts.quality.filter((q) => q.kind === "defect" && q.attributable === "warehouse" && q.at >= f.start && q.at < f.end).reduce((n, q) => n + q.quantity, 0);
  add("Damaged goods", "quality", damaged, "damagePallet", `${damaged} units`);
  // Holding cost = average value × annual rate × reporting days / 365.
  const days = facts.days.filter((d) => d.at >= f.start && d.at < f.end && d.reserveAvg !== null);
  const value = rate("palletValue");
  const holdingRate = rate("holdingRate");
  if (value !== undefined && holdingRate !== undefined && days.length) {
    const average = days.reduce((n, d) => n + d.reserveAvg!, 0) / days.length;
    const periodDays = (f.end - f.start) / 86_400_000;
    lines.push({ component: "Inventory holding", group: "inventory", amount: average * value * (holdingRate / 100) * (periodDays / 365), basis: `${Math.round(average)} pallets × ${value.toLocaleString("en-US")} ₫ × ${holdingRate}% × ${periodDays.toFixed(0)}/365`, status: rates.palletValue!.status });
  } else if (days.length) missing.add(value === undefined ? COST_PARAMETERS.palletValue[0] : COST_PARAMETERS.holdingRate[0]);

  const total = lines.reduce((n, l) => n + l.amount, 0);
  // Holding stock is a cost of capital, kept out of the cost of handling an order.
  const operating = lines.filter((l) => l.group !== "inventory").reduce((n, l) => n + l.amount, 0);
  const picking = lines.filter((l) => l.group.startsWith("pick")).reduce((n, l) => n + l.amount, 0);
  const pallets = days.reduce((n, d) => n + d.inboundPallets + d.outboundPallets, 0);
  const sum = (test: (l: (typeof lines)[number]) => boolean) => lines.filter(test).reduce((n, l) => n + l.amount, 0);
  return {
    lines, total, operating, partial: missing.size > 0, missing: [...missing],
    perOrder: operating && shipped.length ? operating / shipped.length : null,
    perLine: picking && pickedLines ? picking / pickedLines : null,
    perPallet: pallets ? sum((l) => ["unloading", "qc", "putaway", "replenishment", "loading", "staging"].includes(l.group)) / pallets || null : null,
    labour: sum((l) => l.component.includes("abour")), equipment: sum((l) => l.component.startsWith("Equipment")),
    delay: sum((l) => l.component === "Labour waiting or supporting"),
    orders: shipped.length,
  };
}

/** Days of inventory and turnover need cost of goods sold; without it there is no figure. */
export function turnover(rates: Rates, averagePallets: number | null) {
  const cogs = rates.cogsPeriod?.value;
  const value = rates.palletValue?.value;
  if (!cogs || !value || !averagePallets) return { turnover: null, days: null };
  const inventory = averagePallets * value;
  return { turnover: cogs / inventory, days: (inventory / cogs) * 365 };
}
