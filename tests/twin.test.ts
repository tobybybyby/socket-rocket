/** Phase 6: the digital twin's spatial model, data services and replay. */
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moverFor, presetFor } from "../src/components/twin/types";
import measured from "../src/domain/spatial-measured.json";
import { anchorOf, faceCodes, RACK_FACES, RESERVE, ZONES } from "../src/domain/spatial";
import { AGE_BANDS, ageBand, EMPTY_LOCATION, layerNotice, LEGENDS, occupied, paintOf, route, accessPoint, type TwinSnapshot } from "../src/domain/twin";
import { stateFrom } from "../src/domain/replay";
import { ensureControl } from "../src/server/control/setup";
import { seedDemo } from "../src/server/demo-seed";
import { ensureInbound } from "../src/server/inbound/seed";
import { newScenario, runStep } from "../src/server/outbound/scenarios";
import { ensureOutbound } from "../src/server/outbound/seed";
import { follow, locationDetail, replay } from "../src/server/twin/records";
import { movesSince, twinSnapshot } from "../src/server/twin/snapshot";
import { createTempDb } from "./temp-db";

const START = new Date("2026-12-13T07:00:00+07:00");
const NOW = new Date("2026-12-14T09:00:00+07:00");

type Temp = ReturnType<typeof createTempDb>;
let base: Temp;
let snapshot: TwinSnapshot;
let codes: { code: string; type: string }[];
const extra: Temp[] = [];

const take = (t: Temp, role: "WAREHOUSE_MANAGER" | "PICKER" = "WAREHOUSE_MANAGER", now = NOW) =>
  twinSnapshot(t.db, { now, viewer: { role }, mode: "recorded", modeLabel: "Recorded data", engine: null });

const counts = async (t: Temp) => ({
  transactions: await t.db.inventoryTransaction.count(),
  balances: (await t.db.inventoryBalance.aggregate({ _sum: { quantity: true } }))._sum.quantity,
  tasks: await t.db.task.count(),
  audit: await t.db.auditLog.count(),
});

beforeAll(async () => {
  base = createTempDb();
  await seedDemo(base.db, START);
  await ensureInbound(base.db, START);
  await ensureOutbound(base.db);
  await ensureControl(base.db);
  // Closing writes everything into the file, so the copies the tests take are complete.
  await base.db.$disconnect();
  codes = await base.db.location.findMany({ where: { type: { not: "VIRTUAL" } }, select: { code: true, type: true }, orderBy: { code: "asc" } });
  snapshot = await take(base);
});
afterAll(async () => {
  for (const t of [base, ...extra]) await t.dispose();
});

describe("spatial mapping", () => {
  const of = (type: string) => codes.filter((c) => c.type === type).map((c) => anchorOf(c.code)!);
  const places = (type: string) => new Set(of(type).map((a) => `${a.x.toFixed(3)}|${a.y.toFixed(3)}|${a.h}`)).size;

  it("places every database location", () => {
    expect(codes.filter((c) => !anchorOf(c.code)).map((c) => c.code)).toEqual([]);
  });

  it("gives the 1,440 reserve positions one distinct anchor each, 80 on a face", () => {
    expect(of("RESERVE")).toHaveLength(1440);
    expect(places("RESERVE")).toBe(1440);
    expect(RACK_FACES).toHaveLength(18);
    for (const f of RACK_FACES) {
      const face = faceCodes(f.face).map((c) => anchorOf(c)!);
      expect(face).toHaveLength(80);
      expect(new Set(face.map((a) => a.x)).size).toBe(1);
      expect(new Set(face.map((a) => a.h))).toEqual(new Set(RESERVE.levelZ));
    }
    const known = new Set(codes.map((c) => c.code));
    expect(RACK_FACES.flatMap((f) => faceCodes(f.face)).filter((c) => !known.has(c))).toEqual([]);
  });

  it("orders faces left to right and sections from the front", () => {
    expect(RACK_FACES.map((f) => f.x)).toEqual([...RACK_FACES.map((f) => f.x)].sort((a, b) => a - b));
    expect(anchorOf("R01-S01-L01-P01")!.y).toBeLessThan(anchorOf("R01-S08-L01-P01")!.y);
    expect(anchorOf("R19-S01-L01-P01")).toBeNull();
    expect(anchorOf("R01-S09-L01-P01")).toBeNull();
    expect(anchorOf("NOT-A-PLACE")).toBeNull();
  });

  it("maps 162 carton lanes, 7 pallet faces, 21 inbound and 32 outbound staging positions", () => {
    for (const [type, n] of [["CARTON_LANE", 162], ["PICK_FACE", 7], ["INBOUND_STAGING", 21], ["OUTBOUND_STAGING", 32], ["DOCK", 6]] as const) {
      expect(of(type), type).toHaveLength(n);
      expect(places(type), type).toBe(n);
    }
  });

  it("marks what has no source as provisional, never as confirmed", () => {
    expect(anchorOf("DOCK-I3")!.confidence).toBe("provisional");
    expect(anchorOf("RTV-01")!.confidence).toBe("provisional");
    expect(anchorOf("DOCK-I1")!.confidence).toBe("confirmed");
  });

  it("has every movable template in the exported model", () => {
    for (const name of ["load", "pallet", "carton", "forklift", "stacker", "palletJack", "truckInbound", "truckOutbound", "worker"]) {
      expect(Object.keys(measured.templates)).toContain(name);
    }
  });

  it("writes the spatial manifest", () => {
    const manifest = {
      generatedBy: "tests/twin.test.ts",
      units: "metres, origin at the site centre, x right, y back, h up",
      source: measured.source,
      scale: measured.scale,
      zones: ZONES,
      locations: codes.map((c) => ({ type: c.type, ...anchorOf(c.code)! })),
    };
    const round = (_: string, v: unknown) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v);
    const file = "docs/digital-twin/spatial-manifest.json";
    const text = JSON.stringify(manifest, round, 1) + "\n";
    let before = "";
    try {
      before = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    } catch {}
    if (before !== text) writeFileSync(file, text);
    expect(manifest.locations).toHaveLength(codes.length);
  });
});

describe("the snapshot", () => {
  it("shows exactly the stock the balances hold", async () => {
    const balances = await base.db.inventoryBalance.findMany({ where: { quantity: { gt: 0 }, location: { type: { not: "VIRTUAL" } } }, include: { location: true, sku: true } });
    const expected = new Map<string, number>();
    for (const b of balances) expected.set(b.location.code, (expected.get(b.location.code) ?? 0) + b.quantity);
    const shown = new Map(snapshot.locations.filter(occupied).map((l) => [l.code, l.pieces + l.coils]));
    expect(shown).toEqual(expected);
    expect(snapshot.kpi.reserveTotal).toBe(1440);
    expect(snapshot.kpi.reserveOccupied).toBe([...expected.keys()].filter((c) => /^R\d\d-/.test(c)).length);
  });

  it("leaves empty positions empty", () => {
    const states = new Map(snapshot.locations.map((l) => [l.code, l]));
    const balances = new Set(snapshot.locations.filter(occupied).map((l) => l.code));
    const empty = codes.find((c) => c.type === "RESERVE" && !balances.has(c.code) && !states.has(c.code))!;
    expect(paintOf("occupancy", EMPTY_LOCATION(empty.code))).toBeNull();
  });

  it("writes nothing", async () => {
    const before = await counts(base);
    await take(base);
    await follow(base.db, "WD-SK3-WH", { role: "WAREHOUSE_MANAGER" });
    await locationDetail(base.db, "PF-01", { role: "WAREHOUSE_MANAGER" }, NOW);
    await replay(base.db, START, NOW);
    expect(await counts(base)).toEqual(before);
  });

  it("returns only movements newer than the last one seen", async () => {
    const all = await movesSince(base.db, snapshot.highWater - 5);
    expect(all.map((m) => m.id)).toEqual(all.map((m) => m.id).sort((a, b) => a - b));
    expect(all.every((m) => m.id > snapshot.highWater - 5)).toBe(true);
    expect(await movesSince(base.db, snapshot.highWater)).toEqual([]);
  });

  it("separates reserved from occupied", () => {
    const l = { ...EMPTY_LOCATION("R01-S01-L01-P01"), type: "RESERVE" };
    expect(paintOf("occupancy", { ...l, reserved: true })!.label).toBe("Reserved, empty");
    expect(paintOf("occupancy", { ...l, pieces: 1 })!.label).toBe("Occupied");
    expect(paintOf("occupancy", { ...l, pieces: 1, allocated: 1 })!.label).toBe("Occupied and allocated");
    expect(paintOf("occupancy", { ...l, pieces: 1, held: true })!.label).toBe("Held");
    expect(paintOf("occupancy", { ...l, blocked: true })!.label).toBe("Blocked");
  });

  it("calculates the layers and says when there is no data", () => {
    expect(ageBand(0).label).toBe(AGE_BANDS[0].label);
    expect(ageBand(15).label).toBe("15–30 days");
    expect(ageBand(61).label).toBe("Over 60 days");
    const l = { ...EMPTY_LOCATION("PF-01"), pieces: 1 };
    expect(paintOf("picking", { ...l, picks: 0 }, 10)).toBeNull();
    expect(paintOf("picking", { ...l, picks: 10 }, 10)!.colour).toBe(LEGENDS.picking[2].colour);
    expect(layerNotice("picking", { ...snapshot, locations: [l] })).toMatch(/Insufficient data/);
  });

  it("hides colleagues' names from roles that do not supervise", async () => {
    const t = createTempDb(base.url);
    extra.push(t);
    const user = await t.db.user.findFirstOrThrow({ where: { role: "FORKLIFT_OPERATOR" } });
    await t.db.user.update({ where: { id: user.id }, data: { onShift: true, directLabour: true } });
    await t.db.task.create({ data: { type: "PUTAWAY", status: "IN_PROGRESS", assigneeId: user.id, toCode: "R10-S01-L01-P01", equipmentCode: "RT-1", startedAt: NOW, createdAt: NOW } });
    const manager = await take(t);
    const picker = await take(t, "PICKER");
    expect(manager.workers.find((w) => w.code === user.code)).toMatchObject({ label: user.name, location: "R10-S01-L01-P01", equipment: "RT-1" });
    expect(picker.workers.some((w) => w.label === user.name)).toBe(false);
    expect(manager.equipment.find((e) => e.code === "RT-1")).toMatchObject({ assigned: user.name, task: "putaway" });
    expect(picker.equipment.find((e) => e.code === "RT-1")!.assigned).not.toBe(user.name);
  });

  it("offers actions by role", async () => {
    const code = snapshot.locations.find((l) => l.type === "PICK_FACE" && occupied(l))!.code;
    const manager = (await locationDetail(base.db, code, { role: "WAREHOUSE_MANAGER" }, NOW))!;
    const analyst = (await locationDetail(base.db, code, { role: "BUSINESS_ANALYST" }, NOW))!;
    expect(manager.countable).toBe(true);
    expect(analyst.countable).toBe(false);
    expect(manager.actions.map((a) => a.label)).toContain("Request replenishment");
    expect(analyst.actions.map((a) => a.label)).not.toContain("Request replenishment");
  });
});

describe("following a product and replaying", () => {
  it("finds a product, a licence plate and their places", async () => {
    const sku = (await follow(base.db, "wd-sk3-wh", { role: "WAREHOUSE_MANAGER" }))!;
    expect(sku.kind).toBe("SKU");
    expect(sku.locations.length).toBeGreaterThan(0);
    expect(sku.branches.length).toBeGreaterThan(0);
    const lpn = sku.stages.find((s) => s.lpn)!.lpn!;
    const plate = (await follow(base.db, lpn, { role: "PICKER" }))!;
    expect(plate.kind).toBe("LPN");
    expect(plate.stages.length).toBeGreaterThan(0);
    expect(plate.stages.every((s) => s.by === null)).toBe(true);
    expect(await follow(base.db, "NOTHING-AT-ALL", { role: "PICKER" })).toBeNull();
  });

  it("rebuilds today's stock from the ledger, and an earlier day differently", async () => {
    const now = await replay(base.db, new Date("2030-01-01"), new Date("2030-01-02"));
    const rebuilt = new Map(now.start.map((l) => [l.code, l.pieces + l.coils]));
    const actual = new Map(snapshot.locations.filter(occupied).map((l) => [l.code, l.pieces + l.coils]));
    expect(rebuilt).toEqual(actual);
    const past = await replay(base.db, new Date(START.getTime() - 14 * 86_400_000), START);
    expect(past.start.length).toBeLessThan(now.start.length);
    // Applying the movements of the period to its start gives the stock at its end.
    if (!past.truncated) {
      const end = new Map(stateFrom(past.events, past.start).map((l) => [l.code, l.pieces + l.coils]));
      const direct = await replay(base.db, START, new Date(START.getTime() + 1));
      expect(end).toEqual(new Map(direct.start.map((l) => [l.code, l.pieces + l.coils])));
    }
  });
});

describe("movement and simulation", () => {
  it("routes through aisles, never sideways through racking", () => {
    const path = route(accessPoint("IN-S4-1")!, accessPoint("R15-S06-L01-P01")!);
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      // Inside the rack block every leg runs along an aisle.
      if (Math.min(a.y, b.y) >= RESERVE.y0) expect(Math.abs(a.x - b.x)).toBeLessThan(0.01);
    }
  });

  it("draws a movement only between two recorded places", () => {
    const move = { id: 1, type: "PUTAWAY", at: NOW.toISOString(), from: "IN-S1-1", to: "R10-S01-L01-P01", lpn: "LPN-1", sku: "X", quantity: 1, uom: "pc" };
    expect(moverFor(move, 5)).toMatchObject({ born: 5, label: "LPN-1 · 1 pc" });
    expect(moverFor({ ...move, from: "V-SUPPLIER" }, 0)).toBeNull();
    expect(moverFor({ ...move, to: "IN-S1-1" }, 0)).toBeNull();
  });

  it("aims the camera at the same place the plan highlights", () => {
    const a = anchorOf("PF-03")!;
    expect(presetFor({ kind: "location", id: "PF-03" }, snapshot)!.target).toEqual([a.x, a.y]);
  });

  it("follows a demonstration on its own copy and leaves recorded data alone", async () => {
    const before = await counts(base);
    const demo = createTempDb(base.url);
    extra.push(demo);
    const state = await newScenario(demo.db, "A", NOW);
    const first = await take(demo);
    for (let i = 0; i < 6; i++) await runStep(demo.db, state);
    const later = await take(demo, "WAREHOUSE_MANAGER", new Date(state.clock));
    expect(later.highWater).toBeGreaterThanOrEqual(first.highWater);
    expect(await demo.db.task.count()).toBeGreaterThan(0);
    expect(await counts(base)).toEqual(before);
  });
});
