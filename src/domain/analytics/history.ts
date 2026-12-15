/**
 * Twelve months of synthetic warehouse history, generated from a fixed seed. The same seed and end
 * date always give the same records, each day independently of the others. Nothing is stored.
 */
import { FLEET } from "../../config/fleet";
import { dayStart, DAY_MS, isoDay } from "../period";
import { HOUR, STANDARDS, type Activity, type Category, type DayFact, type Downtime, type Employee, type Facts, type OrderFact, type QualityFact, type Shift, type Stage } from "./core";

export const HISTORY_SEED = 20261214;
export const HISTORY_DAYS = 365;

/** A small, fast, reproducible generator (mulberry32). */
export function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, HISTORY_SEED);

export const isQ4 = (day: string) => Number(day.slice(5, 7)) >= 10;
/** Monday to Saturday; the sources do not state the working week (assumption). */
export const isWorkingDay = (start: number) => new Date(start + 12 * HOUR).getUTCDay() !== 0;
const WEEKDAY = [0, 1.14, 1.05, 1.0, 1.02, 1.08, 0.71];

const equipment = [
  ...Array.from({ length: FLEET.reachTrucks }, (_, i) => ({ code: `RT-${i + 1}`, type: "Reach truck", spare: i >= FLEET.reachTrucksActive })),
  ...Array.from({ length: FLEET.electricPalletTrucks }, (_, i) => ({ code: `PJ-${i + 1}`, type: "Electric pallet truck", spare: false })),
  { code: "CONV-01", type: "Conveyor", spare: false },
  { code: "PTL-01", type: "Pick-to-light", spare: false },
  { code: "SCALE-01", type: "Packing scale", spare: false },
  { code: "PRN-1", type: "Label printer", spare: false },
];

export function generateHistory(people: Employee[], now: number, days = HISTORY_DAYS): Facts {
  const shifts: Shift[] = [];
  const activities: Activity[] = [];
  const orders: OrderFact[] = [];
  const dayFacts: DayFact[] = [];
  const downtime: Downtime[] = [];
  const quality: QualityFact[] = [];
  const first = dayStart(now) - (days - 1) * DAY_MS;

  for (let n = 0; n < days; n++) {
    const at = first + n * DAY_MS;
    if (!isWorkingDay(at)) continue;
    const day = isoDay(at);
    const rnd = random(hash(day));
    const between = (a: number, b: number) => a + rnd() * (b - a);
    const chance = (p: number) => rnd() < p;
    const whole = (a: number, b: number) => Math.round(between(a, b));
    const t = (hour: number) => at + Math.round(hour * HOUR);
    const q4 = isQ4(day);
    const demand = (q4 ? 1.3 : 1) * WEEKDAY[new Date(at + 12 * HOUR).getUTCDay()] * between(0.92, 1.08);
    const lines = Math.round(4000 * demand);
    const orderCount = Math.round(200 * demand);
    const supplierLate = chance(0.08);
    const conveyorDown = chance(0.03) ? { from: between(9.5, 11.5), hours: between(0.5, 2) } : null;
    const truckDown = chance(0.04) ? { code: `RT-${whole(1, FLEET.reachTrucksActive)}`, from: between(8, 12), hours: between(1, 4) } : null;
    const shortageDay = chance(0.12);

    // Who is here: the roster for the season, less absences.
    const wanted = q4 ? 18 : 14;
    const roster = people.filter((p) => p.rostered);
    const need: Record<string, number> = { PICKER: q4 ? 13 : 10, PACKING_VAS_OPERATOR: q4 ? 3 : 2, DISPATCH_OFFICER: 1, FORKLIFT_OPERATOR: 1 };
    const taken: Record<string, number> = {};
    const present = roster.filter((p) => (taken[p.role] = (taken[p.role] ?? 0) + 1) <= (need[p.role] ?? 0)).slice(0, wanted).filter(() => !chance(0.035));

    const add = (a: Omit<Activity, "id" | "day" | "outcome" | "ref"> & { outcome?: Activity["outcome"]; ref?: string }) => {
      if (a.start >= now) return;
      const open = a.end === null || a.end > now;
      const id = `H-${day.replaceAll("-", "")}-${activities.length}`;
      activities.push({ ...a, id, day, end: open ? null : a.end, outcome: open ? "Open" : (a.outcome ?? "Done"), ref: a.ref ?? id });
    };
    /** A block of work: the quantity follows from the time and the person's pace against the standard. */
    const work = (p: Employee, stage: Stage, from: number, to: number, unit: Activity["unit"], opts: { category?: Category; queued?: number; equipment?: string; pace?: number; reason?: string; minutesPer?: number } = {}) => {
      const category = opts.category ?? "direct";
      const per = opts.minutesPer ?? STANDARDS[stage]?.minutesPerUnit;
      const quantity = category === "direct" && unit && per ? Math.max(1, Math.round(((to - from) * 60 * (opts.pace ?? 1)) / per)) : 0;
      add({ user: p.code, stage, category, start: t(from), end: t(to), queuedAt: opts.queued === undefined ? undefined : t(opts.queued), quantity, unit: quantity ? unit : null, equipment: opts.equipment, reason: opts.reason });
    };
    /** Direct work interrupted now and then by a wait with a recorded reason. */
    const block = (p: Employee, stage: Stage, from: number, to: number, unit: Activity["unit"], pace: number, queued: number) => {
      const stop = stage.startsWith("pick") && shortageDay && chance(0.3) ? { category: "wait-inventory" as const, reason: "Pick face empty, waiting for replenishment" } : stage === "pick-flow" && conveyorDown && from < conveyorDown.from + conveyorDown.hours && to > conveyorDown.from ? { category: "downtime" as const, reason: "Conveyor stopped" } : chance(0.05) ? { category: "wait-equipment" as const, reason: "Waiting for a pallet truck" } : null;
      if (!stop) return work(p, stage, from, to, unit, { pace, queued });
      const length = stop.category === "downtime" ? Math.min(to - from - 0.2, conveyorDown!.hours * 0.5) : between(0.1, 0.35);
      const start = between(from + 0.1, Math.max(from + 0.11, to - length - 0.1));
      work(p, stage, from, start, unit, { pace, queued });
      work(p, stage, start, start + length, null, { category: stop.category, reason: stop.reason });
      work(p, stage, start + length, to, unit, { pace, queued: start });
    };

    const by = (role: string) => present.filter((p) => p.role === role);
    const pickers = by("PICKER");
    for (const p of present) shifts.push({ day, user: p.code, start: t(7), end: t(16) });

    // Picking: each picker keeps one method for the day, so that the labour split follows the order mix.
    pickers.forEach((p, i) => {
      const skill = 0.9 + (hash(p.code) % 17) / 100;
      const stage: Stage = i % 10 < 2 ? "pick-carton" : i % 10 < 7 ? "pick-flow" : "pick-wire";
      const load = Math.min(1, (lines / 4000) / (pickers.length / 10) * 0.97);
      const pace = skill * between(0.93, 1.05);
      work(p, stage, 6.85, 7, null, { category: "support" });
      block(p, stage, 7 + between(0, 0.1), 7 + 1.85 * load, "lines", pace, 7);
      block(p, stage, 9.5 + between(0, 0.1), 9.5 + 3.3 * load, "lines", pace, 9.5);
      work(p, stage, 13, 13.75, null, { category: "break" });
      if (i % 3 === 0) work(p, "replenishment", 14, 15.6, "movements", { minutesPer: 6.3, pace, queued: 13.5 });
      else if (i % 3 === 1) work(p, "putaway", 14, 15.2, "pallets", { pace: between(0.85, 1.05), queued: 13.2 });
      else if (chance(0.15)) work(p, "support", 14, 15.5, null, { category: "training" });
      else work(p, "count", 14, 15, "counts", { minutesPer: 4, pace, queued: 14 });
    });
    for (const [i, p] of by("PACKING_VAS_OPERATOR").entries()) {
      const pace = between(0.85, 1.05);
      work(p, "packing", 8 + i * 0.1, 11, "cartons", { pace, queued: 7.5 });
      work(p, "packing", 11, 11.75, null, { category: "break" });
      work(p, "packing", 11.75, 14.2, "cartons", { pace, queued: 11 });
      work(p, "kitting", 14.3, 15.6, "kits", { minutesPer: 4, pace, queued: 14 });
    }
    for (const p of by("DISPATCH_OFFICER")) {
      work(p, "staging", 8, 9, "pallets", { minutesPer: 3, queued: 7.8 });
      work(p, "loading", 9, 11.4, "pallets", { minutesPer: 9, pace: between(0.85, 1), queued: 9, equipment: "PJ-1" });
      work(p, "loading", 11.5, 12.25, null, { category: "break" });
      work(p, "loading", 13.5, 15.9, "pallets", { minutesPer: 9, pace: between(0.85, 1), queued: 13.2, equipment: "PJ-2" });
    }
    const inbound = Math.round((q4 ? 52 : 40) * between(0.85, 1.15));
    const arrive = supplierLate ? between(9, 10.5) : between(7.2, 8);
    for (const p of by("FORKLIFT_OPERATOR")) {
      const rt = truckDown ? "RT-3" : "RT-1";
      if (supplierLate) work(p, "unloading", 7, arrive, null, { category: "wait-inventory", reason: "Supplier vehicle late" });
      else work(p, "replenishment", 7, arrive, "movements", { minutesPer: 6.3, queued: 6.5, equipment: rt });
      work(p, "unloading", arrive, arrive + inbound / 18 / 2, "pallets", { queued: arrive - 0.3, pace: between(0.85, 1.05), equipment: "PJ-1" });
      work(p, "putaway", arrive + inbound / 36, arrive + inbound / 36 + 0.25, null, { category: "travel", equipment: rt });
      if (truckDown) work(p, "putaway", truckDown.from + 0.2, truckDown.from + 0.45, null, { category: "wait-equipment", reason: `${truckDown.code} failed; spare truck activated` });
      work(p, "putaway", 11.5, 12.25, null, { category: "break" });
      work(p, "putaway", 12.25, 13.6, "pallets", { pace: between(0.85, 1.05), queued: arrive + 1, equipment: rt });
      work(p, "replenishment", 13.6, 13.9, null, { category: "travel", equipment: rt });
      work(p, "replenishment", 14, 15.8, "movements", { minutesPer: 6.3, queued: 13, equipment: rt });
    }
    // Quality checks on arrivals, recorded against the forklift operator's shift (no separate inspector in the roster).
    if (t(arrive + 1) < now) {
      const defects = chance(0.25) ? whole(1, 2) : 0;
      quality.push({ day, at: t(arrive + 1), kind: "inspection", quantity: inbound, bad: defects, attributable: defects ? "supplier" : null, ref: `IN-${day}` });
      if (defects) quality.push({ day, at: t(arrive + 1), kind: "defect", quantity: defects, bad: defects, attributable: "supplier", ref: `QH-${day}` });
      if (chance(0.3)) quality.push({ day, at: t(14), kind: "defect", quantity: 1, bad: 1, attributable: "warehouse", ref: `DMG-${day}` });
      const returned = whole(0, 6);
      if (returned) quality.push({ day, at: t(10), kind: "return", quantity: returned, bad: whole(0, returned), attributable: "customer", ref: `RET-${day}` });
      const counted = whole(16, 24);
      quality.push({ day, at: t(15), kind: "count", quantity: counted, bad: chance(0.2) ? 1 : 0, attributable: "warehouse", ref: `CC-${day}` });
      if (shortageDay) quality.push({ day, at: t(8), kind: "shortage", quantity: whole(1, 5), bad: 0, attributable: "warehouse", ref: `SH-${day}` });
    }

    // Store orders: 30 % leave with the first wave, 70 % with the second.
    const trouble = (conveyorDown ? 0.12 : 0) + (present.length < wanted - 1 ? 0.06 : 0) + (shortageDay ? 0.03 : 0);
    for (let i = 0; i < orderCount; i++) {
      const wave1 = i < orderCount * 0.3;
      const due = wave1 ? 11.5 : 16;
      const late = chance(0.012 + trouble);
      const picked = wave1 ? between(7.4, 9) : between(10, 13);
      const packed = picked + between(0.2, 1);
      const staged = packed + between(0.1, 0.6);
      const dispatched = late ? due + between(0.1, 1.5) : Math.min(due - 0.05, staged + between(0.4, 1.8));
      const after = (h: number) => (t(h) <= now ? t(h) : undefined);
      orders.push({
        id: `SO-${day.replaceAll("-", "")}-${i + 1}`, day, lines: Math.max(1, Math.round(lines / orderCount + between(-4, 4))),
        orderedAt: t(-24 + between(7, 15)), dueAt: t(due), pickedAt: after(picked), packedAt: after(packed), stagedAt: after(staged),
        dispatchedAt: after(dispatched), deliveredAt: after(dispatched + between(0.6, 1.9) + (late ? 0.8 : 0)), inFull: !chance(shortageDay ? 0.04 : 0.008),
      });
    }

    // Space: a seasonal level with daily noise; the busiest day of the season reaches the planning peak of 643.
    const reserve = Math.round((q4 ? 470 : 300) * between(0.88, 1.15));
    const peak = Math.min(643, Math.round(reserve * between(1.03, 1.12)));
    // Daily aggregates exist only once the day has been worked.
    if (t(16) <= now) dayFacts.push({
      day, at, reserveAvg: reserve, reservePeak: peak, inboundStagingPeak: Math.min(21, Math.round(inbound * between(0.18, 0.32))), outboundStagingPeak: Math.min(32, Math.round((q4 ? 11 : 9) * between(0.7, 1.4))),
      rtvM2: Math.round((10 + ((n % 26) / 26) * 45 + between(0, 6)) * 10) / 10, inboundPallets: inbound, outboundPallets: Math.round((33.6 / 1.3) * demand), plannedOrders: orderCount,
    });

    const fail = (code: string, from: number, hours: number, reason: string, tasks: number, hit: number) => {
      if (t(from) < now) downtime.push({ equipment: code, category: "FAILURE", start: t(from), end: t(from + hours) <= now ? t(from + hours) : null, reason, tasks, orders: hit });
    };
    if (conveyorDown) fail("CONV-01", conveyorDown.from, conveyorDown.hours, "Belt stoppage", pickers.length, Math.round(orderCount * 0.1));
    if (truckDown) fail(truckDown.code, truckDown.from, truckDown.hours, "Hydraulic fault", whole(2, 8), 0);
    if (chance(0.012)) fail("PRN-1", between(8, 14), between(0.3, 1), "Print head fault", whole(1, 4), whole(0, 3));
    if (chance(0.01)) fail("SCALE-01", between(8, 14), between(0.3, 1.5), "Weight reading unstable", whole(1, 6), whole(0, 4));
    if (new Date(at + 12 * HOUR).getUTCDay() === 6 && Number(day.slice(8)) <= 7) {
      for (const e of equipment.filter((x) => x.type !== "Label printer")) if (t(16) < now) downtime.push({ equipment: e.code, category: "PLANNED", start: t(16), end: t(17), reason: "Monthly maintenance", tasks: 0, orders: 0 });
    }
    for (const e of equipment.filter((x) => /truck/i.test(x.type))) if (t(17) < now) downtime.push({ equipment: e.code, category: "CHARGING", start: t(17), end: t(19), reason: "Battery charging after the shift", tasks: 0, orders: 0 });
  }
  return { source: "history", now, employees: people, shifts, activities, orders, days: dayFacts, equipment, downtime, quality };
}
