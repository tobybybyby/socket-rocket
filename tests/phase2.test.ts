import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemo } from "../src/server/demo-seed";
import { postMovement, previewReversal, reverseTransaction, verifyLedger } from "../src/server/ledger";
import { setLocationBlock, skuChangeSchema, updateSku } from "../src/server/master-data";
import { ledgerPage, lotTrace, lpnTrace } from "../src/server/queries";
import { search } from "../src/server/search";
import { createTempDb } from "./temp-db";

const temp = createTempDb();
const { db } = temp;
let supervisor: number;
let forklift: number;
let picker: number;
let manager: number;

beforeAll(async () => {
  await seedDemo(db, new Date("2026-12-13T02:00:00Z"));
  const users = await db.user.findMany();
  const id = (role: string) => users.find((u) => u.role === role)!.id;
  supervisor = id("SHIFT_SUPERVISOR");
  forklift = id("FORKLIFT_OPERATOR");
  picker = id("PICKER");
  manager = id("WAREHOUSE_MANAGER");
});
afterAll(() => temp.dispose());

/** A put-away whose pallet is still whole in its reserve position. */
async function untouchedPutaway() {
  const all = await db.inventoryTransaction.findMany({
    where: { type: "PUTAWAY", reversedBy: null },
    orderBy: { id: "asc" },
  });
  for (const t of all) {
    const balance = await db.inventoryBalance.findFirst({ where: { locationId: t.toLocationId, lpnId: t.toLpnId } });
    if (balance?.quantity === t.quantity) return t;
  }
  throw new Error("no untouched put-away in the seed");
}

describe("reversal preview", () => {
  it("says yes without writing anything", async () => {
    const t = await untouchedPutaway();
    const before = await db.inventoryTransaction.count();
    expect(await previewReversal(db, { transactionId: t.id, operatorId: supervisor })).toEqual({ ok: true });
    expect(await db.inventoryTransaction.count()).toBe(before);
    expect((await verifyLedger(db)).mismatches).toEqual([]);
  });

  it("explains a refusal in the posting service's own words", async () => {
    const t = await untouchedPutaway();
    const result = await previewReversal(db, { transactionId: t.id, operatorId: picker });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/may not post REVERSAL/);
  });
});

describe("reversal safety", () => {
  it("does not put a pallet back into a position that is now occupied or blocked", async () => {
    const t = await untouchedPutaway();
    const moveOut = await postMovement(db, {
      type: "TRANSFER", operatorId: forklift, skuId: t.skuId, lotId: t.lotId, quantity: t.quantity,
      fromLocationId: t.toLocationId, toLocationId: t.fromLocationId, fromStatus: "AVAILABLE", toStatus: "AVAILABLE",
      lpnId: t.toLpnId, toLpnId: t.toLpnId, origin: "RECORDED",
    });
    const position = await db.location.findUniqueOrThrow({ where: { id: t.toLocationId } });

    await setLocationBlock(db, supervisor, position.code, true, "Damaged beam");
    await expect(reverseTransaction(db, { transactionId: moveOut.id, operatorId: supervisor, reason: "back" })).rejects.toThrow(/blocked/);
    await setLocationBlock(db, supervisor, position.code, false, "Beam repaired");

    // Another pallet of the same kind takes the freed position.
    const other = await db.inventoryBalance.findFirstOrThrow({
      where: { skuId: t.skuId, lpnId: { not: t.toLpnId }, location: { type: "RESERVE" }, status: "AVAILABLE" },
    });
    await postMovement(db, {
      type: "TRANSFER", operatorId: forklift, skuId: other.skuId, lotId: other.lotId, quantity: other.quantity,
      fromLocationId: other.locationId, toLocationId: t.toLocationId, fromStatus: "AVAILABLE", toStatus: "AVAILABLE",
      lpnId: other.lpnId, toLpnId: other.lpnId, origin: "RECORDED",
    });
    await expect(reverseTransaction(db, { transactionId: moveOut.id, operatorId: supervisor, reason: "back" })).rejects.toThrow(/occupied/);
    expect((await verifyLedger(db)).mismatches).toEqual([]);
  });

  it("closes the quality record when a hold is reversed", async () => {
    const hold = await db.inventoryTransaction.findFirstOrThrow({ where: { type: "STATUS_CHANGE", toStatus: "HOLD" } });
    await reverseTransaction(db, { transactionId: hold.id, operatorId: supervisor, reason: "Inspected, no damage" });
    const record = await db.qualityHold.findFirstOrThrow();
    expect(record.closedAt).not.toBeNull();
    expect(record.disposition).toMatch(/no damage/);
  });
});

describe("master data", () => {
  const change = {
    description: "Changed", unitWeightKg: "0.2", unitsPerCarton: "10", unitsPerPallet: "100",
    valueClass: "B", velocityClass: "C", unitCostVnd: "", verified: true,
  };

  it("is limited by role and audited", async () => {
    const parsed = skuChangeSchema.parse(change);
    await expect(updateSku(db, picker, "CB-MCB-1P06", parsed)).rejects.toThrow(/role/);
    const changed = await updateSku(db, manager, "CB-MCB-1P06", parsed);
    expect(changed).toContain("unitWeightKg");
    const entry = await db.auditLog.findFirstOrThrow({ where: { entityId: "CB-MCB-1P06" } });
    expect(entry.detail).toMatch(/0\.104 → 0\.2/);
  });

  it("rejects a pallet smaller than a carton", () => {
    expect(skuChangeSchema.safeParse({ ...change, unitsPerPallet: "5" }).success).toBe(false);
  });

  it("requires a reason to block a location", async () => {
    await expect(setLocationBlock(db, supervisor, "IN-S7-3", true, " ")).rejects.toThrow(/reason/);
    await expect(setLocationBlock(db, picker, "IN-S7-3", true, "Spill on floor")).rejects.toThrow(/role/);
  });
});

describe("traceability", () => {
  it("follows a pallet from the supplier to where it is", async () => {
    const trace = (await lpnTrace(db, "LPN-000001"))!;
    expect(trace.history[0].type).toBe("RECEIPT");
    expect(trace.history[1].type).toBe("PUTAWAY");
  });

  it("follows cartons by lot after they leave the pallet", async () => {
    const replenishment = await db.inventoryTransaction.findFirstOrThrow({ where: { type: "REPLENISHMENT", toLpnId: null } });
    const trace = (await lotTrace(db, replenishment.lotId))!;
    expect(trace.balances.some((b) => b.lpnId === null)).toBe(true);
  });

  it("resolves a scanned code", async () => {
    expect(await search(db, "lpn-000001")).toMatchObject({ exact: true, hits: [{ href: "/lpns/LPN-000001" }] });
    expect(await search(db, "TX-000001")).toMatchObject({ exact: true, hits: [{ href: "/transactions/1" }] });
    const partial = await search(db, "WR-CV15");
    expect(partial.exact).toBe(false);
    expect(partial.hits.length).toBeGreaterThan(1);
    expect((await search(db, "NOPE-1")).hits).toEqual([]);
  });

  it("pages and filters the ledger", async () => {
    const first = await ledgerPage(db, "", undefined, 1);
    expect(first.rows).toHaveLength(50);
    const reversals = await ledgerPage(db, "", "REVERSAL", 99);
    expect(reversals.page).toBe(reversals.pages);
    expect(reversals.rows.every((r) => r.type === "REVERSAL")).toBe(true);
  });
});
