import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postMovement, reverseTransaction, verifyLedger, type MovementInput } from "../src/server/ledger";
import { createTempDb } from "./temp-db";

const temp = createTempDb();
const { db } = temp;
const ids = {} as Record<"receiver" | "forklift" | "supervisor" | "picker" | "sku" | "lot" | "lpn" | "vSupplier" | "staging" | "low" | "high", number>;

beforeAll(async () => {
  const user = async (code: string, role: "RECEIVING_OPERATOR" | "FORKLIFT_OPERATOR" | "SHIFT_SUPERVISOR" | "PICKER") =>
    (await db.user.create({ data: { code, name: code, role } })).id;
  ids.receiver = await user("R", "RECEIVING_OPERATOR");
  ids.forklift = await user("F", "FORKLIFT_OPERATOR");
  ids.supervisor = await user("S", "SHIFT_SUPERVISOR");
  ids.picker = await user("P", "PICKER");
  const sku = await db.sku.create({
    data: {
      code: "WR-TEST", description: "Heavy wire", family: "WIRE", baseUom: "coil", unitsPerCarton: 1, unitsPerPallet: 176,
      unitWeightKg: 5.3, valueClass: "A", velocityClass: "A", pickType: "WIRE_CAGE",
    },
  });
  ids.sku = sku.id;
  ids.lot = (await db.lot.create({ data: { skuId: sku.id, lotNo: "L1", receivedAt: new Date() } })).id;
  ids.lpn = (await db.lpn.create({ data: { code: "LPN-T1", type: "REEL_PALLET" } })).id;
  ids.vSupplier = (await db.location.create({ data: { code: "V-SUPPLIER", type: "VIRTUAL" } })).id;
  ids.staging = (await db.location.create({ data: { code: "IN-S1-1", type: "INBOUND_STAGING" } })).id;
  ids.low = (await db.location.create({ data: { code: "D01-B01-L2-P1", type: "RESERVE", level: 2, caged: true } })).id;
  ids.high = (await db.location.create({ data: { code: "D01-B01-L3-P1", type: "RESERVE", level: 3, caged: true } })).id;
});
afterAll(() => temp.dispose());

const receipt = (): MovementInput => ({
  type: "RECEIPT", operatorId: ids.receiver, skuId: ids.sku, lotId: ids.lot, quantity: 176, fromLocationId: ids.vSupplier,
  toLocationId: ids.staging, fromStatus: null, toStatus: "AWAITING_PUTAWAY", toLpnId: ids.lpn, origin: "RECORDED",
});
const putaway = (toLocationId = ids.low): MovementInput => ({
  type: "PUTAWAY", operatorId: ids.forklift, skuId: ids.sku, lotId: ids.lot, quantity: 176, fromLocationId: ids.staging,
  toLocationId, fromStatus: "AWAITING_PUTAWAY", toStatus: "AVAILABLE", lpnId: ids.lpn, toLpnId: ids.lpn, origin: "RECORDED",
});
const stockAt = async (locationId: number) =>
  (await db.inventoryBalance.findMany({ where: { locationId } })).reduce((sum, b) => sum + b.quantity, 0);

describe("posting service", () => {
  it("records a receipt once, even when the same request is repeated", async () => {
    const first = await postMovement(db, { ...receipt(), idempotencyKey: "scan-1" });
    const second = await postMovement(db, { ...receipt(), idempotencyKey: "scan-1" });
    expect(second.id).toBe(first.id);
    expect(first.uom).toBe("coil");
    expect(await stockAt(ids.staging)).toBe(176);
  });

  it("enforces role permissions", async () => {
    await expect(postMovement(db, { ...putaway(), operatorId: ids.picker })).rejects.toThrow(/may not post/);
  });

  it("refuses a heavy pallet above level 2 and changes nothing", async () => {
    await expect(postMovement(db, putaway(ids.high))).rejects.toThrow(/up to level 2/);
    expect(await stockAt(ids.staging)).toBe(176);
    expect(await db.inventoryTransaction.count()).toBe(1);
  });

  it("refuses to move more than is there", async () => {
    await expect(postMovement(db, { ...putaway(), quantity: 177 })).rejects.toThrow(/176/);
  });

  it("reverses with a compensating transaction, once, by an authorised role", async () => {
    const moved = await postMovement(db, putaway());
    expect(await stockAt(ids.low)).toBe(176);

    const args = { transactionId: moved.id, reason: "Wrong pallet scanned" };
    await expect(reverseTransaction(db, { ...args, operatorId: ids.forklift })).rejects.toThrow(/may not post/);
    const reversal = await reverseTransaction(db, { ...args, operatorId: ids.supervisor });

    expect(reversal.reversesId).toBe(moved.id);
    expect(await stockAt(ids.low)).toBe(0);
    expect(await stockAt(ids.staging)).toBe(176);
    await expect(reverseTransaction(db, { ...args, operatorId: ids.supervisor })).rejects.toThrow(/already been reversed/);
    await expect(
      reverseTransaction(db, { transactionId: reversal.id, operatorId: ids.supervisor, reason: "undo" }),
    ).rejects.toThrow(/cannot be reversed/);
  });

  it("cannot reverse when the stock has moved on", async () => {
    const moved = await postMovement(db, putaway());
    await expect(
      reverseTransaction(db, { transactionId: 1, operatorId: ids.supervisor, reason: "late" }),
    ).rejects.toThrow(/holds 0/);
    expect(moved.id).toBeGreaterThan(1);
  });

  it("keeps the ledger immutable at database level", async () => {
    await expect(db.inventoryTransaction.update({ where: { id: 1 }, data: { quantity: 1 } })).rejects.toThrow();
    await expect(db.inventoryTransaction.delete({ where: { id: 1 } })).rejects.toThrow();
  });

  it("reconciles balances with the ledger", async () => {
    expect((await verifyLedger(db)).mismatches).toEqual([]);
  });
});
