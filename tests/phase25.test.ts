import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { demoBarcode } from "../src/domain/catalog";
import { toCsv } from "../src/domain/csv";
import { bucketOf, fifoOrder } from "../src/domain/inventory";
import { statusOf } from "../src/domain/location-status";
import { resolvePeriod } from "../src/domain/period";
import { checkPutaway } from "../src/domain/putaway";
import { currentShift } from "../src/domain/shift";
import { seedDemo } from "../src/server/demo-seed";
import { openExceptions } from "../src/server/exceptions";
import { inventorySnapshot } from "../src/server/inventory";
import { journey } from "../src/server/journey";
import { postMovement, verifyLedger, type MovementInput } from "../src/server/ledger";
import { createSku, setLocationBlock, skuCreateSchema } from "../src/server/master-data";
import { search } from "../src/server/search";
import { towerData } from "../src/server/tower";
import { createTempDb } from "./temp-db";

const NOW = new Date("2026-12-13T05:00:00Z"); // 12:00 in Vietnam
const temp = createTempDb();
const { db } = temp;
const users: Record<string, number> = {};

beforeAll(async () => {
  await seedDemo(db, NOW);
  for (const u of await db.user.findMany()) users[u.role] = u.id;
}, 120_000);
afterAll(() => temp.dispose());

/** A whole available pallet in reserve, and a transfer of it into packing. */
async function transferInput(extra: Partial<MovementInput> = {}): Promise<MovementInput> {
  const b = await db.inventoryBalance.findFirstOrThrow({ where: { status: "AVAILABLE", location: { type: "RESERVE" } } });
  const pack = await db.location.findUniqueOrThrow({ where: { code: "PACK-1" } });
  return {
    type: "TRANSFER", operatorId: users.FORKLIFT_OPERATOR, skuId: b.skuId, lotId: b.lotId, quantity: b.quantity,
    fromLocationId: b.locationId, toLocationId: pack.id, fromStatus: "AVAILABLE", toStatus: "ALLOCATED",
    // Dated before NOW, so the result does not depend on the time of day the tests run.
    lpnId: b.lpnId, toLpnId: b.lpnId, origin: "RECORDED", occurredAt: new Date(NOW.getTime() - 60_000), ...extra,
  };
}

describe("data integrity", () => {
  it("lets only one of two simultaneous allocations have the same stock", async () => {
    const input = await transferInput();
    const results = await Promise.allSettled([postMovement(db, input), postMovement(db, input)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await verifyLedger(db)).mismatches).toEqual([]);
  });

  it("posts a repeated scan once", async () => {
    const input = await transferInput({ idempotencyKey: "scan-1" });
    const first = await postMovement(db, input);
    const second = await postMovement(db, input);
    expect(second.id).toBe(first.id);
  });

  it("refuses the wrong unit of measure and a second pallet in a staging spot", async () => {
    await expect(postMovement(db, await transferInput({ uom: "box" }))).rejects.toThrow(/counted in/);
    const spot = await db.location.findUniqueOrThrow({ where: { code: "IN-S2-1" } });
    await expect(postMovement(db, await transferInput({ toLocationId: spot.id, toStatus: "AVAILABLE" }))).rejects.toThrow(/occupied/);
  });

  it("keeps fragile goods off level 5", () => {
    const breaker = { skuCode: "CB-MCB-1P10", family: "PROTECTION" as const, weightKg: 100, fragile: true };
    expect(() => checkPutaway(breaker, { code: "R11-S01-L05-P01", level: 5, caged: false })).toThrow(/level/);
  });
});

describe("inventory views", () => {
  it("puts every unit in exactly one bucket", async () => {
    const { positions, summaries } = await inventorySnapshot(db, NOW.getTime());
    const stored = await db.inventoryBalance.aggregate({ _sum: { quantity: true } });
    expect(positions.reduce((n, p) => n + p.quantity, 0)).toBe(stored._sum.quantity);
    for (const s of summaries) {
      const buckets = positions.filter((p) => p.skuId === s.sku.id);
      expect(buckets.reduce((n, p) => n + p.quantity, 0)).toBe(s.onHand);
      expect(s.available).toBeLessThanOrEqual(s.onHand);
    }
    expect(positions.some((p) => p.bucket === "Damaged")).toBe(true);
    expect(bucketOf("HOLD", "UNVERIFIED")).toBe("Quarantined");
  });

  it("orders lots first in, first out and names location status", () => {
    const lot = (lotNo: string, day: string) => ({ lotNo, receivedAt: new Date(day) });
    expect(fifoOrder([lot("B", "2026-02-02"), lot("A", "2026-01-01")])[0].lotNo).toBe("A");
    const place = { type: "RESERVE", blocked: false, maintenance: false };
    expect(statusOf(place, [])).toBe("Empty");
    expect(statusOf({ ...place, blocked: true, maintenance: true }, [])).toBe("Under maintenance");
  });
});

describe("control tower", () => {
  const today = () => resolvePeriod("today", NOW.getTime(), { start: "06:00", end: "16:30" });

  it("agrees with the balances it summarises", async () => {
    const data = await towerData(db, today(), {}, NOW.getTime());
    const occupied = await db.location.count({ where: { type: "RESERVE", balances: { some: {} } } });
    expect(data.occupancy.positions).toBe(occupied);
    expect(data.occupancyTrend.at(-1)!.positions).toBe(occupied);
    // The plan is for about 310 pallets; history must not drain or flood the racks.
    expect(Math.min(...data.occupancyTrend.map((p) => p.positions))).toBeGreaterThan(280);
    // Dock-to-stock is measured from vehicle docking; data without inbound records has none (see phase3.test.ts).
    expect(data.dockToStock.value).toBeNull();
    expect(data.shipped.current).toBeGreaterThan(0);
  });

  it("compares a part-day with the same part of yesterday", () => {
    const p = today();
    expect(p.end - p.start).toBe(p.previous.end - p.previous.start);
    expect(p.start - p.previous.start).toBe(86_400_000);
    expect(currentShift([{ label: "Pick block 2", startTime: "11:30", endTime: "14:30", kind: "PICK" }], NOW).name).toMatch(/Pick block 2/);
  });

  it("raises exceptions from data and drops them when the cause is gone", async () => {
    const before = await openExceptions(db, NOW);
    expect(before.some((a) => a.title === "Damaged goods on hold")).toBe(true);
    await setLocationBlock(db, users.SHIFT_SUPERVISOR, "IN-S7-3", true, "Floor repair", true);
    expect((await openExceptions(db, NOW)).some((a) => a.entity === "IN-S7-3")).toBe(true);
    await setLocationBlock(db, users.SHIFT_SUPERVISOR, "IN-S7-3", false, "Repair done");
    expect((await openExceptions(db, NOW)).some((a) => a.entity === "IN-S7-3")).toBe(false);
  });
});

describe("journey and search", () => {
  it("follows a shipment back to its receipt", async () => {
    const ship = await db.inventoryTransaction.findFirstOrThrow({ where: { type: "SHIP" } });
    const result = (await journey(db, ship.referenceId!))!;
    expect(result.kind).toBe("Document");
    expect(result.events.map((e) => e.type)).toEqual(expect.arrayContaining(["RECEIPT", "PUTAWAY", "STAGE", "LOAD", "SHIP"]));
    expect(await journey(db, "NOTHING-1")).toBeNull();
  });

  it("finds products by name and groups the kinds", async () => {
    const hits = (await search(db, "Enclosure")).hits;
    expect(hits.some((h) => h.kind === "Product")).toBe(true);
    expect((await search(db, "SHP-DEMO-0001")).hits[0].kind).toBe("Shipment");
    expect((await search(db, "Forklift")).hits.some((h) => h.kind === "Employee")).toBe(true);
  });
});

describe("master data", () => {
  const input = {
    code: "cb-new-1", name: "Test breaker", description: "Entered in a test", family: "PROTECTION", baseUom: "pc",
    pickType: "CARTON_FLOW", unitWeightKg: "0.1", unitsPerCarton: "10", unitsPerPallet: "100", valueClass: "C",
    velocityClass: "C", unitCostVnd: "", verified: false, barcode: demoBarcode(999),
  };

  it("creates a product once, as recorded data, for permitted roles", async () => {
    const parsed = skuCreateSchema.parse(input);
    await expect(createSku(db, users.PICKER, parsed)).rejects.toThrow(/role/);
    expect(await createSku(db, users.WAREHOUSE_MANAGER, parsed)).toBe("CB-NEW-1");
    await expect(createSku(db, users.WAREHOUSE_MANAGER, parsed)).rejects.toThrow(/already exists/);
    await expect(createSku(db, users.WAREHOUSE_MANAGER, { ...parsed, code: "CB-NEW-2" })).rejects.toThrow(/already belongs/);
    expect((await db.sku.findUniqueOrThrow({ where: { code: "CB-NEW-1" } })).synthetic).toBe(false);
  });

  it("rejects inconsistent limits and wire outside the cage", () => {
    expect(skuCreateSchema.safeParse({ ...input, minQty: "50", maxQty: "10" }).success).toBe(false);
    expect(skuCreateSchema.safeParse({ ...input, family: "WIRE" }).success).toBe(false);
    expect(demoBarcode(1)).toMatch(/^200\d{10}$/);
    expect(toCsv(["a"], [["=1+1"], ['say "hi", ok']])).toContain("'=1+1\r\n\"say \"\"hi\"\", ok\"");
  });
});
