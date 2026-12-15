/** Phase 7: workforce planning, KPI calculation, scenarios, provenance, permissions and isolation. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessUnverified } from "../src/domain/access";
import { expansion } from "../src/domain/analytics/capacity";
import { HOUR, PROVENANCE, SOURCES, STANDARDS, mean, percentile, performanceEfficiency, productivity, timeByCategory, utilisation, type Activity, type Facts } from "../src/domain/analytics/core";
import { costs, turnover, type Rates } from "../src/domain/analytics/cost";
import { generateHistory } from "../src/domain/analytics/history";
import { bottlenecks, recommendations } from "../src/domain/analytics/insights";
import { capacityHistory, change, kpiValues, processStages, timeFor } from "../src/domain/analytics/metrics";
import { analyticsWindow } from "../src/domain/analytics/period";
import { calculate, PRESETS, reallocation } from "../src/domain/analytics/planning";
import { can } from "../src/domain/rbac";
import { employees, historyFacts, occupancyByDay, recordedFacts } from "../src/server/analytics/facts";
import { buildReport, toCsv, toExcel } from "../src/server/analytics/reports";
import * as service from "../src/server/analytics/service";
import { dayPlan, liveBoard, planConflicts, standardPlan, type Block } from "../src/server/analytics/workforce";
import { zoneMetrics } from "../src/server/analytics/zones";
import { ensureControl } from "../src/server/control/setup";
import { seedDemo } from "../src/server/demo-seed";
import { ensureInbound } from "../src/server/inbound/seed";
import { verifyLedger } from "../src/server/ledger";
import { ensureOutbound } from "../src/server/outbound/seed";
import { createTempDb } from "./temp-db";

const NOW = new Date("2026-12-14T10:00:00+07:00");
const DAY = "2026-12-14";
const at = (h: number, day = DAY) => Date.parse(`${day}T00:00:00+07:00`) + h * HOUR;

const work = (patch: Partial<Activity> & { start: number; end: number | null }): Activity => ({ id: `${patch.user}${patch.start}`, day: DAY, user: "U1", stage: "putaway", category: "direct", quantity: 1, unit: "pallets", ref: "x", outcome: "Done", ...patch });
const empty: Facts = { source: "recorded", now: at(16), employees: [], shifts: [], activities: [], orders: [], days: [], equipment: [], downtime: [], quality: [] };
const filter = { start: at(0), end: at(24) };

let temp: ReturnType<typeof createTempDb>;
let history: Facts;
let ctx: service.Ctx;

beforeAll(async () => {
  temp = createTempDb();
  await seedDemo(temp.db);
  await ensureInbound(temp.db);
  await ensureOutbound(temp.db);
  await ensureControl(temp.db);
  ctx = { db: temp.db, user: await temp.db.user.findUniqueOrThrow({ where: { code: "U001" } }), at: NOW };
  history = generateHistory(await employees(temp.db, "Q4"), NOW.getTime(), 90);
});
afterAll(() => temp.dispose());

describe("workforce", () => {
  it("separates user accounts from the rostered headcount", async () => {
    const accounts = await temp.db.user.count();
    const std = (await employees(temp.db)).filter((e) => e.rostered);
    expect(std).toHaveLength(14);
    expect(accounts).toBeGreaterThan(std.length);
  });
  it("rosters 14 on a standard day and 18 in Q4, the relief driver counted once", async () => {
    const q4 = (await employees(temp.db, "Q4")).filter((e) => e.rostered);
    expect(q4).toHaveLength(18);
    expect(new Set(q4.map((e) => e.code)).size).toBe(18);
    const relief = q4.filter((e) => e.role === "PICKER" && e.equipment.includes("Reach truck"));
    expect(relief.length).toBeLessThanOrEqual(1);
  });
  it("does not count a cross-trained person twice", () => {
    const facts: Facts = { ...empty, shifts: [{ day: DAY, user: "U1", start: at(7), end: at(16) }, { day: DAY, user: "U1", start: at(7), end: at(16) }], activities: [work({ start: at(8), end: at(10) }), work({ stage: "pick-flow", start: at(9), end: at(11) })] };
    const t = timeFor(facts, filter);
    expect(t.byUser.size).toBe(1);
    expect(t.total.direct).toBe(3 * HOUR);
    expect(t.scheduled).toBe(9 * HOUR);
  });
  it("flags overlapping assignments, missing qualification, shared equipment and overtime", async () => {
    const people = await employees(temp.db);
    const picker = people.find((p) => p.rostered && p.role === "PICKER")!;
    const other = people.find((p) => p.rostered && p.role === "FORKLIFT_OPERATOR")!;
    const block = (user: string, stage: Block["stage"], from: number, to: number, equipment: string | null = null): Block => ({ id: null, user, stage, startMin: from * 60, endMin: to * 60, equipment });
    const kinds = planConflicts([block(picker.code, "pick-flow", 7, 9), block(picker.code, "count", 8, 10), block(picker.code, "qc", 17, 18, "RT-1"), block(other.code, "putaway", 17, 18, "RT-1")], people, { pickers: [8, 8] }).map((c) => c.kind);
    for (const kind of ["Overlap", "Qualification", "Equipment", "Overtime", "Break", "Understaffed"]) expect(kinds).toContain(kind);
  });
  it("plans a standard day without clashes and within availability", async () => {
    const people = await employees(temp.db);
    const conflicts = planConflicts(standardPlan(people), people, { pickers: [0, 0] });
    expect(conflicts.filter((c) => ["Overlap", "Qualification", "Equipment", "Availability"].includes(c.kind))).toEqual([]);
  });
  it("validates a move before saving it and records an audit entry", async () => {
    const { blocks } = await dayPlan(temp.db, await employees(temp.db), DAY);
    await expect(service.moveAssignment(ctx, { day: DAY, index: 0, startMin: 3 * 60 })).rejects.toThrow(/available hours/);
    const at1 = blocks.findIndex((b) => b.stage === "break" && b.startMin === 13 * 60);
    const audits = await temp.db.auditLog.count({ where: { action: "SCHEDULE_CHANGE" } });
    const first = blocks[0];
    // Moving a block onto the same person's break overlaps it and is refused.
    const rest = blocks.find((b) => b.user === first.user && b.stage === "break")!;
    await expect(service.moveAssignment(ctx, { day: DAY, index: 0, startMin: rest.startMin })).rejects.toThrow(/overlaps/);
    expect(at1).toBeGreaterThanOrEqual(0);
    await service.moveAssignment(ctx, { day: DAY, index: at1, startMin: blocks[at1].startMin + 15 });
    expect(await temp.db.auditLog.count({ where: { action: "SCHEDULE_CHANGE" } })).toBe(audits + 1);
    expect((await dayPlan(temp.db, await employees(temp.db), DAY)).edited).toBe(true);
    await service.resetPlan(ctx, DAY);
  });
  it("shows the live board from records only, with statuses and the rostered count", async () => {
    const facts = await recordedFacts(temp.db, NOW);
    const board = await liveBoard(temp.db, facts, NOW);
    expect(board.kpis.scheduled).toBe(14);
    expect(board.kpis.accounts).toBeGreaterThan(14);
    expect(board.members.every((m) => m.status)).toBe(true);
  });
});

describe("time and productivity", () => {
  it("takes authorised breaks and training out of eligible time", () => {
    const t = timeByCategory([{ start: at(7), end: at(16) }], [{ start: at(7), end: at(11), category: "direct" }, { start: at(11), end: at(12), category: "break" }, { start: at(12), end: at(13), category: "training" }, { start: at(13), end: at(14), category: "travel" }]);
    const u = utilisation(t);
    expect(u.net).toBe(7 * HOUR);
    expect(u.direct).toBeCloseTo((4 / 7) * 100);
    expect(u.operational).toBeCloseTo((5 / 7) * 100);
  });
  it("reconciles intervals: the categories add up to the scheduled time, overnight included", () => {
    const window = { start: at(22), end: at(30) };
    const t = timeByCategory([window], [{ start: at(21), end: at(23), category: "direct" }, { start: at(22.5), end: at(26), category: "wait-equipment" }, { start: at(29), end: at(40), category: "support" }]);
    expect(Object.values(t).reduce((a, b) => a + b, 0)).toBe(window.end - window.start);
    expect(t.direct).toBe(HOUR);
  });
  it("reports equipment waiting separately from work", () => {
    const t = timeByCategory([{ start: at(7), end: at(9) }], [{ start: at(7), end: at(8), category: "wait-equipment" }]);
    expect(t["wait-equipment"]).toBe(HOUR);
    expect(utilisation(t).waiting).toBe(50);
  });
  it("keeps individual and team unloading rates apart", () => {
    // A two-person crew unloading 18 pallets in one dock hour is on standard; neither person is given 18 an hour.
    const crew = ["U1", "U2"].map((user) => work({ user, stage: "unloading", start: at(8), end: at(9), quantity: 9 }));
    expect(productivity(crew)[0].perHour).toBe(9);
    expect(performanceEfficiency(crew).value).toBeCloseTo(100);
  });
  it("earns standard hours across stages", () => {
    const list = [work({ start: at(8), end: at(9), quantity: 30 }), work({ stage: "qc", start: at(9), end: at(10), quantity: 30 })];
    const e = performanceEfficiency(list);
    expect(e.earned).toBeCloseTo((30 * 2.9 + 30 * 2) / 60);
    expect(e.value).toBeCloseTo((e.earned / 2) * 100);
  });
  it("never adds different units together", () => {
    const outputs = productivity([work({ start: at(8), end: at(9), quantity: 10 }), work({ stage: "pick-flow", unit: "lines", start: at(9), end: at(10), quantity: 99 })]);
    expect(outputs.map((o) => o.unit)).toEqual(["pallets", "lines"]);
  });
  it("invents no standard where none is documented", () => {
    expect(STANDARDS.kitting).toBeUndefined();
    expect(STANDARDS.packing?.basis).toBe("assumption");
  });
});

describe("demand calculator", () => {
  it("gives 49.63 h of picking on a standard day and 64.51 h in Q4", () => {
    expect(calculate(PRESETS.A.inputs).hours.picking).toBeCloseTo(49.63, 2);
    expect(calculate(PRESETS.B.inputs).hours.picking).toBeCloseTo(64.515, 2);
  });
  it("staffs the two waves", () => {
    const [w1, w2] = calculate(PRESETS.A.inputs).waves;
    expect(w1.concurrent).toBeCloseTo(7.44, 2);
    expect(w2.concurrent).toBeCloseTo(9.93, 2);
    const q4 = calculate(PRESETS.B.inputs).waves;
    expect(q4[0].concurrent).toBeCloseTo(9.68, 2);
    expect(q4[1].concurrent).toBeCloseTo(12.9, 2);
  });
  it("reports too few qualified pickers and rejects a mix that is not 100%", () => {
    const short = calculate({ ...PRESETS.A.inputs, pickers: 5 });
    expect(short.risk).toBe("High");
    expect(short.backlogLines).toBeGreaterThan(0);
    expect(calculate({ ...PRESETS.A.inputs, mixWire: 30 }).errors[0]).toMatch(/not 100/);
  });
  it("shows the effect of a reallocation on both departments", () => {
    const m = reallocation(PRESETS.A.inputs);
    expect(m.after.picking!).toBeLessThan(m.before.picking!);
    expect(m.after.packing!).toBeGreaterThan(m.before.packing!);
  });
  it("restores truck capacity when the spare is assigned", () => {
    expect(calculate(PRESETS["F+"].inputs).truckPct!).toBeLessThan(calculate(PRESETS.F.inputs).truckPct!);
  });
});

describe("KPI calculations", () => {
  const facts: Facts = {
    ...empty,
    activities: [
      work({ start: at(8), end: at(8.5), queuedAt: at(7.5) }),
      work({ user: "U2", start: at(8), end: at(9), queuedAt: at(7) }),
      work({ user: "U3", start: at(9), end: null, outcome: "Open" }),
      work({ user: "U4", stage: "pick-flow", unit: "lines", start: at(8), end: at(9) }),
    ],
  };
  it("measures waiting and processing from the timestamps", () => {
    const stage = processStages(facts, filter).find((s) => s.stage === "putaway")!;
    expect(stage.wait).toBe(45);
    expect(stage.avg).toBe(45);
    expect(stage.cycle).toBe(90);
    expect(stage.wip).toBe(1);
  });
  it("does not add parallel stages into one duration", () => {
    const stages = processStages(facts, filter);
    expect(stages.map((s) => s.stage).sort()).toEqual(["pick-flow", "putaway"]);
    expect(stages.find((s) => s.stage === "pick-flow")!.cycle).toBeNull();
  });
  it("interpolates percentiles", () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4], 90)).toBeCloseTo(3.7);
    expect(percentile([], 50)).toBeNull();
    expect(mean([])).toBeNull();
  });
  it("compares equal elapsed parts of incomplete periods", () => {
    const w = analyticsWindow("today", NOW.getTime());
    expect(w.partial).toBe(true);
    expect(w.previous.end - w.previous.start).toBe(w.end - w.start);
  });
  it("gives no figure rather than a zero when a denominator is zero", () => {
    const k = kpiValues(empty, filter);
    for (const key of ["fill", "otif", "accuracy", "reserve", "productivity", "utilisation", "cycle"] as const) expect(k[key].value).toBeNull();
    expect(change(k.fill, k.fill)).toBeNull();
  });
  it("leaves out missing timestamps instead of treating them as zero", () => {
    const stage = processStages({ ...empty, activities: [work({ start: at(8), end: at(9) })] }, filter)[0];
    expect(stage.wait).toBeNull();
    expect(stage.cycle).toBeNull();
  });
  it("reads legacy transactions without inbound records and keeps reversed work out", async () => {
    const facts = await recordedFacts(temp.db, NOW);
    expect(facts.days.some((d) => d.inboundPallets > 0)).toBe(true);
    expect(facts.days.every((d) => d.inboundStagingPeak === null)).toBe(true);
  });
  it("weights occupancy by time", async () => {
    const days = await occupancyByDay(temp.db, 0, NOW.getTime());
    for (const d of days.values()) {
      expect(d.avg).toBeLessThanOrEqual(d.peak);
      expect(d.peak).toBeLessThanOrEqual(1440);
    }
    expect(days.size).toBeGreaterThan(0);
  });
  it("calculates capacity against each area's own limit", () => {
    expect(expansion(643).map((e) => Math.round(e.utilisation))).toEqual([45, 37, 30]);
    const rows = capacityHistory({ ...empty, days: [{ day: DAY, at: at(0), reserveAvg: 1300, reservePeak: 1310, inboundStagingPeak: 10, outboundStagingPeak: 30, rtvM2: 80, inboundPallets: 0, outboundPallets: 0, plannedOrders: 0 }] }, filter);
    expect(rows.map((r) => r.above85)).toEqual([1, 0, 1, 1]);
  });
});

describe("cost", () => {
  const facts: Facts = { ...empty, employees: [{ code: "U1", name: "A", role: "PICKER", primary: "pick-flow", secondary: [], equipment: [], zone: "PICK", rostered: true, active: true }], activities: [work({ stage: "pick-flow", unit: "lines", start: at(8), end: at(10), quantity: 100 })], orders: [{ id: "O1", day: DAY, lines: 100, orderedAt: at(0), dueAt: at(12), dispatchedAt: at(11), inFull: true }] };
  it("prices labour, packaging and per order", () => {
    const rates: Rates = { labourPicker: { value: 50_000, status: "ASSUMED" }, cartonPack: { value: 9_000, status: "ASSUMED" }, labelUnit: { value: 1_000, status: "ASSUMED" } };
    const c = costs(facts, filter, rates);
    expect(c.operating).toBe(110_000);
    expect(c.perOrder).toBe(110_000);
    expect(c.perLine).toBe(1_000);
    expect(c.partial).toBe(false);
  });
  it("marks a missing rate instead of counting it as zero", () => {
    const c = costs(facts, filter, {});
    expect(c.partial).toBe(true);
    expect(c.missing.length).toBeGreaterThan(0);
    expect(c.perOrder).toBeNull();
    expect(turnover({}, 300)).toEqual({ turnover: null, days: null });
  });
  it("audits every change to a cost assumption", async () => {
    await service.saveCosts(ctx, [{ key: "labourPicker", value: "48000" }], "ASSUMED");
    await service.saveCosts(ctx, [{ key: "labourPicker", value: "" }], "ASSUMED");
    expect(await temp.db.auditLog.count({ where: { entityType: "CostParameter" } })).toBe(2);
    await expect(service.saveCosts(ctx, [{ key: "labourPicker", value: "-1" }], "ASSUMED")).rejects.toThrow();
    await service.loadDemoCosts(ctx);
    const rates = await service.loadRates(temp.db);
    expect(rates.labourPicker?.status).toBe("SYNTHETIC");
    expect(rates.cogsPeriod).toBeUndefined();
  });
});

describe("scenarios, recommendations and the twin", () => {
  it("saves, compares and deletes scenarios without touching stock or assignments", async () => {
    const before = [await temp.db.inventoryTransaction.count(), await temp.db.inventoryBalance.findMany({ orderBy: { id: "asc" } }), await temp.db.task.findMany({ orderBy: { id: "asc" } })];
    await service.saveScenario(ctx, { name: "Peak test", inputs: PRESETS.H.inputs as unknown as Record<string, number> });
    const saved = await temp.db.savedScenario.findFirstOrThrow();
    expect(calculate(JSON.parse(saved.inputs)).lines).toBe(6000);
    await service.saveScenario(ctx, { id: saved.id, name: "Renamed", inputs: JSON.parse(saved.inputs) });
    expect((await temp.db.savedScenario.findUniqueOrThrow({ where: { id: saved.id } })).name).toBe("Renamed");
    await service.deleteScenario(ctx, saved.id);
    await expect(service.saveScenario(ctx, { name: "Bad mix", inputs: { ...PRESETS.A.inputs, mixWire: 90 } })).rejects.toThrow(/100/);
    expect([await temp.db.inventoryTransaction.count(), await temp.db.inventoryBalance.findMany({ orderBy: { id: "asc" } }), await temp.db.task.findMany({ orderBy: { id: "asc" } })]).toEqual(before);
  });
  it("gives every recommendation its evidence and keeps the decision", async () => {
    const window = { start: NOW.getTime() - 30 * 24 * HOUR, end: NOW.getTime() };
    const list = recommendations(history, window, { openReplenishment: 0, openExceptions: 0 });
    expect(list.length).toBeGreaterThan(0);
    for (const r of list) {
      expect(r.evidence.length).toBeGreaterThan(0);
      expect(r.dataQuality).toMatch(/Synthetic/);
    }
    await expect(service.review(ctx, { key: list[0].key, status: "DISMISSED", reason: "", assignee: "" })).rejects.toThrow(/reason/);
    await service.review(ctx, { key: list[0].key, status: "DISMISSED", reason: "Already handled", assignee: "" });
    expect((await temp.db.recommendationState.findUniqueOrThrow({ where: { key: list[0].key } })).status).toBe("DISMISSED");
  });
  it("labels causes as confirmed only when a reason was recorded", () => {
    for (const b of bottlenecks(history, { start: NOW.getTime() - 30 * 24 * HOUR, end: NOW.getTime() })) {
      const reasons = new Set(history.activities.filter((a) => a.stage === b.stage && a.reason).map((a) => a.reason));
      for (const c of b.confirmed) expect(reasons.has(c)).toBe(true);
    }
  });
  it("gives the twin the same figures as the analytics, by zone", () => {
    const window = { start: NOW.getTime() - 30 * 24 * HOUR, end: NOW.getTime() };
    const zones = zoneMetrics(history, window, "30d");
    expect(zones.source).toMatch(/Synthetic/);
    const putaway = processStages(history, window).find((s) => s.stage === "replenishment")!;
    expect(zones.processing.find((z) => z.code === "AXIS")).toBeDefined();
    expect(putaway.tasks).toBeGreaterThan(0);
    expect(zones.capacity.find((z) => z.code === "RESERVE")!.value).toBeCloseTo(kpiValues(history, window).reserve.value!);
  });
  it("gives no travel-based figure for the unverified faces R01–R04", () => {
    expect(["R01-01-1", "R04-08-5"].every(accessUnverified)).toBe(true);
    expect(accessUnverified("R05-01-1")).toBe(false);
    // No analytics measure is a distance or a speed, so none can be derived from an estimated route.
    const stage = processStages(history, { start: NOW.getTime() - 7 * 24 * HOUR, end: NOW.getTime() })[0];
    expect(Object.keys(stage).filter((k) => /distance|speed/i.test(k))).toEqual([]);
    expect(PROVENANCE.estimated).toMatch(/Estimated/);
  });
});

describe("history, reports and permissions", () => {
  it("generates the same history from the same seed and writes nothing", async () => {
    const before = await temp.db.inventoryTransaction.count();
    const a = await historyFacts(temp.db, NOW);
    const b = generateHistory(await employees(temp.db, "Q4"), NOW.getTime());
    expect(b.activities.length).toBe(a.activities.length);
    expect(b.orders.slice(0, 20)).toEqual(a.orders.slice(0, 20));
    expect(await temp.db.inventoryTransaction.count()).toBe(before);
    expect(Math.max(...a.days.map((d) => d.reservePeak ?? 0))).toBeLessThanOrEqual(1440);
    expect(a.activities.every((x) => x.end === null || x.end >= x.start)).toBe(true);
    expect(SOURCES.history.note).toMatch(/not evidence/);
  });
  it("exports the figures shown on the dashboard, with their provenance", async () => {
    const window = { start: NOW.getTime() - 7 * 24 * HOUR, end: NOW.getTime() };
    const previous = { start: window.start - 7 * 24 * HOUR, end: window.start };
    const report = await buildReport(temp.db, history, "weekly", window, previous, "WAREHOUSE_MANAGER");
    const fill = report.tables[0].rows.find((r) => r[0] === "Order fulfilment rate")!;
    expect(fill[1]).toBe(Math.round(kpiValues(history, window).fill.value! * 100) / 100);
    const csv = toCsv(report);
    expect(csv).toContain("Synthetic 12-month history");
    expect(csv).toContain(String(fill[1]));
    expect(toExcel(report)).toContain("<Worksheet");
    const restricted = await buildReport(temp.db, history, "cost", window, previous, "BUSINESS_ANALYST");
    expect(restricted.tables).toEqual([]);
  });
  it("restricts individual performance, planning and cost by role", () => {
    expect(can("WAREHOUSE_MANAGER", "cost.manage")).toBe(true);
    expect(can("SHIFT_SUPERVISOR", "workforce.schedule")).toBe(true);
    expect(can("SHIFT_SUPERVISOR", "cost.view")).toBe(false);
    expect(can("BUSINESS_ANALYST", "scenario.manage")).toBe(true);
    for (const p of ["employee.view", "workforce.schedule", "cost.view", "recommendation.review"] as const) expect(can("BUSINESS_ANALYST", p)).toBe(false);
    for (const p of ["workforce.view", "employee.view", "analytics.view", "cost.view"] as const) expect(can("PICKER", p)).toBe(false);
  });
  it("leaves the ledger balanced", async () => {
    expect((await verifyLedger(temp.db)).mismatches).toEqual([]);
  });
});
