/** Phase 6.5: spatial validation of the corrected model. Writes the validation report. */
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessUnverified, UNVERIFIED_ACCESS_FACES } from "../src/domain/access";
import { categoryOf } from "../src/domain/events";
import { recommend } from "../src/domain/putaway-engine";
import { LAYER_FILTERS, layerView } from "../src/domain/filters";
import { follow, replay } from "../src/server/twin/records";
import { advanceCartons, handling, loadState, placePose, vehiclePath } from "../src/domain/motion";
import { anchorOf, CONFIDENCE, DOCKS, faceCodes, FLOW_RACKS, LAYOUT, RESERVE } from "../src/domain/spatial";
import { AISLES } from "../src/domain/twin";
import { validateSpatial } from "../src/domain/validation";
import { ensureControl } from "../src/server/control/setup";
import { newScenario, runStep, scenarioSteps } from "../src/server/outbound/scenarios";
import { twinSnapshot } from "../src/server/twin/snapshot";
import { seedDemo } from "../src/server/demo-seed";
import { ensureInbound } from "../src/server/inbound/seed";
import { ensureOutbound } from "../src/server/outbound/seed";
import { spatialValidation, type ValidationReport } from "../src/server/twin/validation";
import { createTempDb } from "./temp-db";

const START = new Date("2026-12-13T07:00:00+07:00");

let base: ReturnType<typeof createTempDb>;
let result: ValidationReport;
let codes: { code: string; type: string }[];

beforeAll(async () => {
  base = createTempDb();
  await seedDemo(base.db, START);
  await ensureInbound(base.db, START);
  await ensureOutbound(base.db);
  await ensureControl(base.db);
  result = await spatialValidation(base.db);
  codes = await base.db.location.findMany({ where: { type: { not: "VIRTUAL" } }, select: { code: true, type: true } });
});
afterAll(async () => base.dispose());

const check = (id: string) => result.checks.find((c) => c.id === id)!;

describe("spatial validation", () => {
  it("passes the rack and position checks", () => {
    for (const id of ["ids", "faces", "anchors", "overlap", "levels", "floating", "penetration", "zones", "staging", "selectable", "duplicate-anchors", "duplicate-pallets"]) {
      expect(check(id), JSON.stringify(check(id))).toMatchObject({ result: "pass" });
    }
  });

  it("covers the first and last faces and sections, all five levels, both positions and the wire cage", () => {
    for (const face of ["R01", "R06", "R07", "R18"]) {
      for (const section of ["S01", "S08"]) {
        for (let level = 1; level <= 5; level++) {
          for (const pos of ["P01", "P02"]) {
            const a = anchorOf(`${face}-${section}-L0${level}-${pos}`)!;
            expect(a.h).toBe(RESERVE.levelZ[level - 1]);
            expect(a.zone).toBe(Number(face.slice(1)) <= 6 ? "CAGE" : "RESERVE");
            expect(a.y - a.d / 2).toBeGreaterThanOrEqual(RESERVE.y0);
            expect(a.y + a.d / 2).toBeLessThanOrEqual(RESERVE.y1);
          }
        }
      }
    }
  });

  it("claims no reserve position as confirmed just because it has coordinates", () => {
    for (const c of faceCodes("R08")) expect(result.status[c]).toBe("geometry");
    expect(result.counts.invalid).toBe(0);
  });

  it("draws the documented forward picking: 7 pallet faces and 9 racks of 6 lanes on 3 levels", () => {
    expect(FLOW_RACKS).toHaveLength(9);
    expect(LAYOUT.flow.pitch).toBeCloseTo(2.44, 2);
    expect((LAYOUT.faces.x1 - LAYOUT.faces.x0) / 7).toBeCloseTo(1.3, 2);
    expect(FLOW_RACKS[8].x1 - LAYOUT.faces.x0).toBeGreaterThan(30);
    expect(FLOW_RACKS[8].x1 - LAYOUT.faces.x0).toBeLessThan(32);
    expect(codes.filter((s) => s.type === "PICK_FACE")).toHaveLength(7);
    for (const r of FLOW_RACKS) {
      for (let level = 1; level <= 3; level++) {
        for (let lane = 1; lane <= 6; lane++) {
          const a = anchorOf(`${r.code}-L${level}-N${lane}`)!;
          expect(a.x).toBeGreaterThan(r.x0);
          expect(a.x).toBeLessThan(r.x1);
        }
      }
    }
  });

  it("has nine facing aisles and a spine of at least 4.5 m", () => {
    expect(AISLES).toHaveLength(9);
    expect(RESERVE.y1 - RESERVE.y0).toBeCloseTo(22.4, 1);
    expect(check("aisle").result).toBe("pass");
  });

  it("reports the cage aisles that only the fence separates from the spine, and no other crossing", () => {
    const crossed = validateSpatial(codes).routes.flatMap((r) => r.crosses);
    expect([...new Set(crossed)]).toEqual(["cage front fence"]);
    for (const r of result.routes) expect(r.name).toMatch(/^R0[1-4]-/);
  });

  it("gives no travel distance for exactly the faces the routes cannot reach, and keeps the failure", () => {
    const faces = [...new Set(result.routes.map((r) => r.name.split("-")[0]))];
    for (const f of faces) expect(accessUnverified(f)).toBe(true);
    for (const code of codes.map((c) => c.code).filter(accessUnverified)) expect(UNVERIFIED_ACCESS_FACES).toContain(code.slice(0, 3));
    for (const f of ["R05", "R06", "R07"]) expect(accessUnverified(f)).toBe(false);
    expect(result.checks.find((c) => c.id === "paths")?.result).toBe("fail");

    const wire = { skuCode: "W", family: "WIRE" as const, weightKg: 400, velocity: "A" as const, rowsWithSku: [] as string[] };
    const positions = ["R01", "R05"].map((row) => ({ code: `${row}-S01-L01-P01`, rackRow: row, bay: 1, level: 1, position: 1, caged: true, blocked: false, maintenance: false, occupied: false, reserved: false }));
    const [first, second] = recommend(wire, positions);
    expect([first.rackRow, second.rackRow]).toEqual(["R05", "R01"]);
    expect(first.distanceM).toBeGreaterThan(0);
    expect(second.distanceM).toBeNull();
    expect(second.score).toBe(first.score);
  });

  it("writes the validation report", () => {
    const rows = result.checks.map((c) => `| ${c.label} | ${c.result === "pass" ? "Pass" : c.result === "warn" ? "Warning" : "**Fail**"} | ${c.detail} |`);
    const listed = result.checks.filter((c) => c.items.length).map((c) => `### ${c.label}\n\n${c.items.slice(0, 12).map((i) => `- ${i}`).join("\n")}${c.items.length > 12 ? `\n- … ${c.detail}` : ""}`);
    const counts = [...Object.entries(CONFIDENCE).map(([k, v]) => [v.label, result.counts[k as keyof typeof result.counts]]), ["Invalid", result.counts.invalid], ["Unmapped", result.counts.unmapped]];
    writeFileSync("docs/digital-twin/SPATIAL_VALIDATION_REPORT.md", `# Spatial validation report

Written by \`tests/refinement.test.ts\` on a freshly seeded database; the same checks run in the twin under **Validate** against whatever data is on screen.

## Results

| Check | Result | Finding |
|---|---|---|
${rows.join("\n")}

## Mapping confidence of ${result.total} database locations

| Status | Locations |
|---|---|
${counts.map(([k, v]) => `| ${k} | ${v} |`).join("\n")}

- **Confirmed**: the model object and the documented item identify each other (quarantine floor, conveyor belt, docks O1–O3, I1, I2).
- **Geometry-derived**: measured from the corrected model, but which record it stands for is a convention (for example section 1 nearest the spine).
- **Rule-derived**: calculated inside a modelled area by a stated rule (pallet faces, carton lanes, staging slots, benches).
- **Provisional**: no source gives the position (I3, annex cells, kit buffer).

## Items the checks list

${listed.join("\n\n") || "None."}

## What is and is not verified

| Question | Status |
|---|---|
| Inventory location mapping | Valid for the statuses above; says where stock is recorded, not how to reach it |
| Equipment accessibility | **None verified**: no route has been surveyed on site |
| Movement paths | All estimated, including those that are clear in the model |
| Physical access to R01–R04 | **Unresolved** (${UNVERIFIED_ACCESS_FACES.length} faces, 320 positions): the real cage gates are unknown |

No distance, speed, labour benchmark, route optimisation or equipment productivity figure may use an R01–R04 route. Put-away gives no distance for them and ranks all cage faces without travel. Recorded stock movements and recorded task durations are not affected.

## Unresolved differences

1. **Cage access.** The model's wire cage has a continuous front fence with one door (at the aisle between R05 and R06). The aisles serving R01–R04 can only be reached through the fence, and the ${(RESERVE.y0 - LAYOUT.cageFrontY).toFixed(2)} m between fence and racks is too narrow to drive along. No gates have been invented: please confirm where the cage gates are.
2. **Section and position order** (A-50): section 1 is taken as nearest the spine; the documents do not say.
3. **Annex cell positions** and the **kit buffer** and **I3** places are provisional and stay editable.
4. **Flow racks** are built from the model's own shelf and post parts; the lane dividers are not physical measurements of the real racks.
`);
    expect(result.checks.filter((c) => c.result === "fail").map((c) => c.id)).toEqual(["paths"]);
  });
});

describe("movement between recorded states", () => {
  it("reverses a truck onto its dock and drives it out again, without jumps", () => {
    for (const [dock, outbound] of [["I1", false], ["I3", false], ["O1", true], ["O3", true]] as const) {
      const d = DOCKS.find((x) => x.code === dock)!;
      for (const [from, to] of [[{ kind: "gate" }, { kind: "wait", slot: 1 }], [{ kind: "wait", slot: 1 }, { kind: "dock", code: dock }], [{ kind: "dock", code: dock }, { kind: "gate" }]] as const) {
        const path = vehiclePath(from, to, outbound);
        const start = placePose(from, outbound);
        const end = placePose(to, outbound);
        expect(Math.hypot(path.at(0).x - start.x, path.at(0).y - start.y)).toBeLessThan(0.01);
        expect(Math.hypot(path.at(path.duration).x - end.x, path.at(path.duration).y - end.y)).toBeLessThan(0.01);
        let before = path.at(0);
        for (let t = 0.05; t <= path.duration; t += 0.05) {
          const now = path.at(t);
          expect(Math.hypot(now.x - before.x, now.y - before.y)).toBeLessThan(1);
          // Nothing drives into the building: the dock is as far back as a truck goes.
          expect(now.y).toBeLessThanOrEqual(d.truckY + 0.01);
          before = now;
        }
        if (to.kind === "dock") {
          expect(path.reverse.at(-1)).toBe(true);
          const last = path.at(path.duration - 0.3);
          expect(last.x).toBeCloseTo(d.x, 1);
          expect(Math.sin(last.yaw)).toBeCloseTo(-1, 2);
        }
      }
    }
  });

  it("keeps a handled pallet in exactly one place: source, forks, then destination", () => {
    for (const [from, to] of [["IN-S4-1", "R10-S04-L04-P01"], ["R08-S03-L05-P02", "PF-04"], ["OUT-S4-1", "DOCK-O2"]]) {
      const a = anchorOf(from)!;
      const b = anchorOf(to)!;
      const job = handling(a, b, { x: 12.5, y: LAYOUT.axisY });
      expect(job.at(0).load).toEqual({ x: a.x, y: a.y, h: a.h });
      expect(job.at(job.placedAt).load).toEqual({ x: b.x, y: b.y, h: b.h });
      let carried = false;
      let height = 0;
      for (let t = 0; t <= job.duration; t += 0.05) {
        const s = job.at(t);
        if (s.carrying) {
          carried = true;
          height = Math.max(height, s.load.h);
          expect(t).toBeLessThan(job.placedAt + 0.05);
        }
        if (t > job.placedAt) expect(s.carrying).toBe(false);
      }
      expect(carried).toBe(true);
      expect(height).toBeCloseTo(Math.max(a.h, b.h, 0.15), 1);
    }
  });

  it("stops cartons at their station and never lets one into the one ahead", () => {
    let cartons = [{ code: "A", at: 0, target: 8 }, { code: "B", at: 0, target: 20 }];
    cartons = [{ ...cartons[0], at: 1 }, cartons[1]];
    for (let i = 0; i < 400; i++) {
      const next = advanceCartons(cartons, 0.1);
      cartons = cartons.map((c) => ({ ...c, at: next.get(c.code)! }));
      expect(cartons[0].at - cartons[1].at).toBeGreaterThanOrEqual(0.75 - 1e-9);
    }
    expect(cartons[0].at).toBeCloseTo(8);
    expect(cartons[1].at).toBeCloseTo(7.25);
    // The first one is confirmed: it leaves, and the second continues to its own station.
    cartons[0].target = 25;
    for (let i = 0; i < 400; i++) {
      const next = advanceCartons(cartons, 0.1);
      cartons = cartons.map((c) => ({ ...c, at: next.get(c.code)! }));
    }
    expect(cartons.map((c) => c.at)).toEqual([expect.closeTo(25), expect.closeTo(20)]);
  });

  it("names the loading state of a vehicle from its records", () => {
    expect(loadState("docked", 0, 4)).toBe("empty");
    expect(loadState("loading", 2, 4)).toBe("partly loaded");
    expect(loadState("loading", 4, 4)).toBe("full");
    expect(loadState("sealed", 4, 4)).toBe("ready to leave");
    expect(loadState("departed", 4, 4)).toBe("departed");
  });
});

describe("pick-and-pass demonstration", () => {
  it("moves one confirmation at a time and runs through to delivery on a copy", async () => {
    await base.db.$disconnect();
    const copy = createTempDb(base.url);
    const state = await newScenario(copy.db, "H", START);
    let cartons = 0;
    let refused = "";
    while (state.index < scenarioSteps("H").length) {
      await runStep(copy.db, state);
      const s = await twinSnapshot(copy.db, { now: START, viewer: { role: "WAREHOUSE_MANAGER" }, mode: "demo", modeLabel: "H", engine: "outbound" });
      cartons = Math.max(cartons, s.cartons.length);
      for (const c of s.cartons) expect(c.stops.map((x) => x.rack)).toEqual([...c.stops.map((x) => x.rack)].sort((a, b) => a - b));
      const last = state.log.at(-1)!.text;
      if (last.includes("Refused at")) refused = last;
    }
    expect(cartons).toBe(3);
    expect(refused).toContain("light stays on");
    await copy.dispose();
  }, 120_000);
});

describe("layer filters and drill-down", () => {
  const picture = () => twinSnapshot(base.db, { now: new Date("2026-12-14T09:00:00+07:00"), viewer: { role: "WAREHOUSE_MANAGER" }, mode: "recorded", modeLabel: "Recorded data", engine: null });

  it("narrows each layer only by its own filters and traces every entry to a record", async () => {
    const s = await picture();
    for (const layer of Object.keys(LAYER_FILTERS) as (keyof typeof LAYER_FILTERS)[]) {
      const view = layerView(layer, s, {});
      expect(Object.keys(view.options).sort()).toEqual([...LAYER_FILTERS[layer]].sort());
      expect(view.match).toBeNull();
      if (view.records.length) expect(view.records.every((r) => r.href || r.select)).toBe(true);
      else expect(view.empty).toBeTruthy();
    }
    const a = layerView("abc", s, { abc: "A" });
    expect(a.records.length).toBeGreaterThan(0);
    expect([...a.match!].every((code) => s.locations.find((l) => l.code === code)!.abc === "A")).toBe(true);
    // A filter that belongs to another layer changes nothing.
    expect(layerView("equipment", s, { abc: "A" }).match).toBeNull();
    const none = layerView("condition", s, { condition: "returned", zone: "PACK" });
    expect(none.records).toEqual([]);
    expect(none.empty).toBe("Nothing recorded matches these filters.");
    const held = layerView("reverse", s, { condition: "damaged" });
    expect(held.records.every((r) => r.title.startsWith("Quarantine hold"))).toBe(true);
  });

  it("lists everyone on shift but places only people with a task", async () => {
    const s = await picture();
    expect(s.workforce.planned).toBe(14);
    expect(s.roster.length).toBeGreaterThanOrEqual(s.workers.length);
    expect(s.roster.filter((w) => w.status === "Available").every((w) => w.location === null)).toBe(true);
    expect(s.equipment.filter((e) => e.type === "Electric pallet jack")).toHaveLength(2);
    expect(s.equipment.filter((e) => e.type === "Reach truck")).toHaveLength(3);
    expect(Object.keys(s.products).length).toBe(await base.db.sku.count());
  });
});

describe("replay events and product journey", () => {
  it("sorts recorded actions into event types", () => {
    expect(["GATE_ARRIVAL", "DOCK_ASSIGN", "PALLET_UNLOAD", "QC_START", "PUTAWAY", "PICK_SHORTAGE", "PICK", "SHIP", "LOAD", "RTV_LOAD", "EQUIPMENT_FAULT", "SKU_UPDATE"].map(categoryOf))
      .toEqual(["vehicles", "docks", "receiving", "qc", "putaway", "exceptions", "picking", "dispatch", "staging", "returns", "faults", null]);
  });

  it("marks events without writing anything, and says where a unit is in its journey", async () => {
    const counts = () => Promise.all([base.db.inventoryTransaction.count(), base.db.auditLog.count(), base.db.inventoryBalance.count()]);
    const before = await counts();
    const past = await replay(base.db, new Date("2026-11-01"), new Date("2027-01-01"));
    const kinds = new Set(past.marks.map((m) => m.category));
    for (const kind of ["vehicles", "docks", "receiving", "qc", "putaway"]) expect(kinds).toContain(kind);
    expect([...past.marks].sort((a, b) => a.at.localeCompare(b.at))).toEqual(past.marks);
    expect(past.docked.length).toBeGreaterThan(0);
    const unit = await base.db.inventoryTransaction.findFirstOrThrow({ where: { type: "PUTAWAY" }, include: { toLpn: true, lpn: true } });
    const found = (await follow(base.db, (unit.toLpn ?? unit.lpn)!.code, { role: "WAREHOUSE_MANAGER" }))!;
    expect(found.progress.current).toBeTruthy();
    expect(found.progress.next).toBeTruthy();
    expect(found.stages.at(-1)!.to).toBeTruthy();
    expect(await counts()).toEqual(before);
  });
});
