import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { maxLevelFor } from "../src/domain/putaway";
import { seedDemo } from "../src/server/demo-seed";
import { verifyLedger } from "../src/server/ledger";
import { createTempDb } from "./temp-db";

const temp = createTempDb();
const { db } = temp;

beforeAll(() => seedDemo(db, new Date("2026-12-13T02:00:00Z")));
afterAll(() => temp.dispose());

describe("demonstration data", () => {
  it("matches the warehouse configuration", async () => {
    expect(await db.sku.count()).toBe(81);
    expect(await db.sku.count({ where: { pickType: "WIRE_CAGE" } })).toBe(24);
    expect(await db.location.count({ where: { type: "RESERVE" } })).toBe(1440);
    expect(await db.location.count({ where: { type: "PICK_FACE" } })).toBe(7);
    expect(await db.location.count({ where: { type: "CARTON_LANE" } })).toBe(162);
    expect(await db.location.count({ where: { type: "CARTON_LANE", assignedSkuId: { not: null } } })).toBe(147);
    expect(await db.location.count({ where: { type: "INBOUND_STAGING" } })).toBe(21);
    expect(await db.location.count({ where: { type: "OUTBOUND_STAGING" } })).toBe(32);
  });

  it("obeys the put-away rules for every stored pallet", async () => {
    const stored = await db.inventoryBalance.findMany({ where: { location: { type: "RESERVE" } }, include: { sku: true, location: true } });
    expect(stored.length).toBeGreaterThan(250);
    for (const b of stored) {
      const weightKg = b.quantity * b.sku.unitWeightKg;
      expect(weightKg).toBeLessThanOrEqual(1000);
      expect(b.location.caged).toBe(b.sku.family === "WIRE");
      // A part pallet may have been stored while still full, so compare with the full pallet.
      const full = b.sku.unitsPerPallet * b.sku.unitWeightKg;
      expect(b.location.level!).toBeLessThanOrEqual(maxLevelFor({ skuCode: b.sku.code, family: b.sku.family, weightKg: full }));
    }
  });

  it("reconciles with the ledger and is marked as simulated", async () => {
    expect((await verifyLedger(db)).mismatches).toEqual([]);
    expect(await db.inventoryTransaction.count({ where: { origin: { not: "SEED_SIMULATED" } } })).toBe(0);
    expect(await db.inventoryTransaction.count({ where: { type: "REVERSAL" } })).toBe(1);
  });
});
