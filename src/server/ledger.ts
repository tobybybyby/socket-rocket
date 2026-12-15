/**
 * Inventory posting service: the only code that writes InventoryTransaction and InventoryBalance.
 * Every change is double-ended (source → destination) and atomic.
 */
import type { PrismaClient, Prisma } from "../generated/prisma/client";
import type { DataOrigin, StockStatus } from "../generated/prisma/enums";
import { RuleViolation } from "../domain/errors";
import { ONE_PALLET_TYPES } from "../domain/location-status";
import { isVirtual, MOVEMENT_PERMISSION, validateShape, type MovementKind } from "../domain/movements";
import { checkPutaway } from "../domain/putaway";
import { can } from "../domain/rbac";

export interface MovementInput {
  type: MovementKind;
  operatorId: number;
  skuId: number;
  lotId: number;
  quantity: number;
  /** When a caller states a unit (a scan or an interface message), it must be the SKU base unit. */
  uom?: string;
  fromLocationId: number;
  toLocationId: number;
  fromStatus: StockStatus | null;
  toStatus: StockStatus | null;
  lpnId?: number | null;
  toLpnId?: number | null;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  idempotencyKey?: string | null;
  origin: DataOrigin;
  /** Set only by the demo seed. User transactions take the server time. */
  occurredAt?: Date;
}

type Tx = Prisma.TransactionClient;

export const balanceKey = (skuId: number, lotId: number, locationId: number, lpnId: number | null, status: StockStatus) =>
  `${skuId}|${lotId}|${locationId}|${lpnId ?? "-"}|${status}`;

export function postMovement(db: PrismaClient, input: MovementInput) {
  if (input.type === "REVERSAL") {
    throw new RuleViolation("USE_REVERSE", "Reversals are posted through reverseTransaction.");
  }
  return db.$transaction((tx) => post(tx, input, null));
}

/** For services that must update their own records in the same database transaction as the movement. */
export function postWithin(tx: Prisma.TransactionClient, input: MovementInput) {
  return post(tx, input, null);
}

type ReversalArgs = { transactionId: number; operatorId: number; reason: string; origin?: DataOrigin; occurredAt?: Date };

/** Posts the exact inverse of an earlier transaction. The original is never edited. */
export function reverseTransaction(db: PrismaClient, args: ReversalArgs) {
  return db.$transaction((tx) => reverse(tx, args));
}

/** For services that must update their own records in the same database transaction as a reversal. */
export function reverseWithin(tx: Prisma.TransactionClient, args: ReversalArgs) {
  return reverse(tx, args);
}

class Rollback extends Error {}

/** Runs the real reversal and rolls it back, so the answer can never differ from what posting would do. */
export async function previewReversal(
  db: PrismaClient,
  args: { transactionId: number; operatorId: number },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    await db.$transaction(async (tx) => {
      await reverse(tx, { ...args, reason: "preview" });
      throw new Rollback();
    });
  } catch (error) {
    if (error instanceof Rollback) return { ok: true };
    if (error instanceof RuleViolation) return { ok: false, reason: error.message };
    throw error;
  }
  return { ok: true };
}

async function reverse(tx: Tx, args: ReversalArgs) {
  const original = await tx.inventoryTransaction.findUnique({
    where: { id: args.transactionId },
    include: { reversedBy: true, toLpn: true },
  });
  if (!original) throw new RuleViolation("NOT_FOUND", "Transaction not found.");
  if (original.type === "REVERSAL") {
    throw new RuleViolation("NOT_REVERSIBLE", "A reversal cannot be reversed. Post the movement again.");
  }
  if (original.reversedBy) throw new RuleViolation("ALREADY_REVERSED", "This transaction has already been reversed.");
  // Inbound records would no longer match the stock if one of their movements were undone here.
  if (original.referenceType === "ASN" || original.referenceType === "PUTAWAY_TASK") {
    throw new RuleViolation("NOT_REVERSIBLE", "Posted by the inbound workflow. Correct it through quality inspection or the put-away task.");
  }
  const reversal = await post(
    tx,
    {
      type: "REVERSAL",
      operatorId: args.operatorId,
      skuId: original.skuId,
      lotId: original.lotId,
      quantity: original.quantity,
      fromLocationId: original.toLocationId,
      toLocationId: original.fromLocationId,
      fromStatus: original.toStatus,
      toStatus: original.fromStatus,
      lpnId: original.toLpnId,
      toLpnId: original.lpnId,
      reason: args.reason,
      referenceType: original.referenceType,
      referenceId: original.referenceId,
      origin: args.origin ?? "RECORDED",
      occurredAt: args.occurredAt,
    },
    original.id,
  );
  // Undoing a hold also closes the quality record that the hold opened.
  if (original.toStatus === "HOLD" && original.fromStatus !== "HOLD" && original.toLpn) {
    await tx.qualityHold.updateMany({
      where: { lpnCode: original.toLpn.code, closedAt: null },
      data: { closedAt: args.occurredAt ?? new Date(), disposition: `Reversed: ${args.reason}` },
    });
  }
  return reversal;
}

async function post(tx: Tx, input: MovementInput, reversesId: number | null) {
  if (input.idempotencyKey) {
    const existing = await tx.inventoryTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) return existing;
  }
  const operator = await tx.user.findUnique({ where: { id: input.operatorId } });
  if (!operator?.active) throw new RuleViolation("OPERATOR", "Unknown or inactive operator.");
  if (!can(operator.role, MOVEMENT_PERMISSION[input.type])) {
    throw new RuleViolation("FORBIDDEN", `The role of ${operator.name} may not post ${input.type}.`);
  }

  const sku = await tx.sku.findUniqueOrThrow({ where: { id: input.skuId } });
  const from = await tx.location.findUniqueOrThrow({ where: { id: input.fromLocationId } });
  const to = await tx.location.findUniqueOrThrow({ where: { id: input.toLocationId } });
  const lot = await tx.lot.findUniqueOrThrow({ where: { id: input.lotId } });
  if (lot.skuId !== sku.id) throw new RuleViolation("LOT", "The lot belongs to a different SKU.");

  if (input.uom && input.uom !== sku.baseUom) {
    throw new RuleViolation("UOM", `${sku.code} is counted in ${sku.baseUom}, not ${input.uom}.`);
  }
  validateShape({ ...input, fromCode: from.code, toCode: to.code });
  const lpnId = input.lpnId ?? null;
  const toLpnId = input.toLpnId ?? null;

  // Source: take the stock out first, so a same-location status change stays consistent.
  if (!isVirtual(from.code)) {
    const key = balanceKey(sku.id, lot.id, from.id, lpnId, input.fromStatus!);
    const balance = await tx.inventoryBalance.findUnique({ where: { key } });
    if (!balance || balance.quantity < input.quantity) {
      throw new RuleViolation(
        "INSUFFICIENT_STOCK",
        `${from.code} holds ${balance?.quantity ?? 0} of ${sku.code}; ${input.quantity} requested.`,
      );
    }
    const remaining = balance.quantity - input.quantity;
    await protectReservations(tx, input, { skuId: sku.id, lotId: lot.id, locationId: from.id, lpnId, code: from.code }, remaining);
    if (remaining === 0) await tx.inventoryBalance.delete({ where: { key } });
    else await tx.inventoryBalance.update({ where: { key }, data: { quantity: { decrement: input.quantity } } });
  }

  if (!isVirtual(to.code)) {
    // Blocking and occupancy also apply to reversals: the place may have changed since the movement.
    if (to.blocked && from.id !== to.id) {
      throw new RuleViolation("BLOCKED", `${to.code} is blocked: ${to.blockReason ?? "no reason recorded"}.`);
    }
    if (input.type !== "REVERSAL" && to.assignedSkuId && to.assignedSkuId !== sku.id) {
      throw new RuleViolation("WRONG_LOCATION", `${to.code} is assigned to another SKU.`);
    }
    // A position reserved for a put-away task takes only that task's pallet.
    if (to.type === "RESERVE" && from.id !== to.id && input.type !== "REVERSAL") {
      const reservation = await tx.locationReservation.findUnique({ where: { locationCode: to.code } });
      if (reservation) {
        const task = await tx.task.findUniqueOrThrow({ where: { id: reservation.taskId } });
        const lpn = toLpnId ? await tx.lpn.findUnique({ where: { id: toLpnId } }) : null;
        if (task.lpnCode !== lpn?.code) throw new RuleViolation("RESERVED", `${to.code} is reserved for another put-away task.`);
      }
    }
    if (ONE_PALLET_TYPES.includes(to.type) && from.id !== to.id) {
      const others = await tx.inventoryBalance.findMany({ where: { locationId: to.id } });
      const mixed = to.type !== "OUTBOUND_STAGING"; // a consolidated load pallet carries several products
      if (others.some((b) => b.lpnId !== toLpnId || (mixed && b.skuId !== sku.id))) {
        throw new RuleViolation("OCCUPIED", `${to.code} is already occupied.`);
      }
      // A reversal restores a position that passed the put-away rules when it was first used.
      if (to.type === "RESERVE" && input.type !== "REVERSAL") {
        const already = others.reduce((sum, b) => sum + b.quantity, 0);
        checkPutaway(
          { skuCode: sku.code, family: sku.family, fragile: sku.fragile, weightKg: (already + input.quantity) * sku.unitWeightKg },
          { code: to.code, level: to.level!, caged: to.caged },
        );
      }
    }
    const key = balanceKey(sku.id, lot.id, to.id, toLpnId, input.toStatus!);
    await tx.inventoryBalance.upsert({
      where: { key },
      create: {
        key,
        skuId: sku.id,
        lotId: lot.id,
        locationId: to.id,
        lpnId: toLpnId,
        status: input.toStatus!,
        quantity: input.quantity,
      },
      update: { quantity: { increment: input.quantity } },
    });
  }

  return tx.inventoryTransaction.create({
    data: {
      type: input.type,
      occurredAt: input.occurredAt,
      operatorId: operator.id,
      skuId: sku.id,
      lotId: lot.id,
      quantity: input.quantity,
      uom: sku.baseUom,
      lpnId,
      toLpnId,
      fromLocationId: from.id,
      toLocationId: to.id,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      reason: input.reason,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      origin: input.origin,
      reversesId,
      idempotencyKey: input.idempotencyKey,
    },
  });
}

/**
 * Stock reserved for orders may not be taken by another movement. The pick and replenishment
 * services move their reservation before they post. Quality overrides a reservation: stock put
 * on hold or counted away releases it, and the order line shows the shortage.
 */
async function protectReservations(
  tx: Tx,
  input: MovementInput,
  at: { skuId: number; lotId: number; locationId: number; lpnId: number | null; code: string },
  remaining: number,
) {
  if (input.fromStatus !== "AVAILABLE") return;
  const open = await tx.allocation.findMany({
    where: { status: "OPEN", skuId: at.skuId, lotId: at.lotId, locationId: at.locationId, lpnId: at.lpnId },
    orderBy: { id: "desc" },
  });
  let excess = open.reduce((n, a) => n + a.quantity, 0) - remaining;
  if (excess <= 0) return;
  if (input.toStatus !== "HOLD" && input.type !== "ADJUSTMENT") {
    throw new RuleViolation("RESERVED_STOCK", `${excess} of the stock at ${at.code} is reserved for orders. Release the allocation first.`);
  }
  for (const a of open) {
    if (excess <= 0) break;
    const take = Math.min(excess, a.quantity);
    excess -= take;
    await tx.allocation.update({
      where: { id: a.id },
      data: a.quantity === take && a.pickedQty === 0 ? { quantity: 0, status: "RELEASED" } : { quantity: a.quantity - take },
    });
    if (a.lineId) {
      await tx.outboundLine.update({ where: { id: a.lineId }, data: { allocatedQty: { decrement: take }, shortQty: { increment: take }, shortReason: "QUALITY_HOLD" } });
    }
  }
}

/** Recomputes stock from the ledger and lists every key where the stored balance differs. */
export async function verifyLedger(db: PrismaClient) {
  const [txs, balances, virtual] = await Promise.all([
    db.inventoryTransaction.findMany(),
    db.inventoryBalance.findMany(),
    db.location.findMany({ where: { type: "VIRTUAL" }, select: { id: true } }),
  ]);
  const outside = new Set(virtual.map((l) => l.id));
  const expected = new Map<string, number>();
  const add = (key: string, q: number) => expected.set(key, (expected.get(key) ?? 0) + q);
  for (const t of txs) {
    if (!outside.has(t.fromLocationId)) add(balanceKey(t.skuId, t.lotId, t.fromLocationId, t.lpnId, t.fromStatus!), -t.quantity);
    if (!outside.has(t.toLocationId)) add(balanceKey(t.skuId, t.lotId, t.toLocationId, t.toLpnId, t.toStatus!), t.quantity);
  }
  for (const b of balances) add(b.key, -b.quantity);
  const mismatches = [...expected].filter(([, diff]) => diff !== 0).map(([key, difference]) => ({ key, difference }));
  return { transactions: txs.length, balances: balances.length, mismatches };
}
