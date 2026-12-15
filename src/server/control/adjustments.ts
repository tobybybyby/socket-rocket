/**
 * The only route by which a count or an investigation changes stock. A request is approved by
 * somebody other than the requester and the counter, posts once, and is undone only by a reversal.
 */
import { ADJUSTMENT_TYPES, type AdjustmentType } from "../../domain/control";
import { VIRTUAL } from "../../domain/movements";
import type { StockStatus } from "../../generated/prisma/enums";
import { reverseWithin } from "../ledger";
import { actor, audit, clearExceptions, code, fail, inTx, lastTransactionId, locationByCode, move, needReason, type Ctx, type Tx } from "./core";

const balanceRows = (tx: Tx, skuId: number, locationCode: string) =>
  tx.inventoryBalance.findMany({ where: { skuId, location: { code: locationCode } }, include: { lot: true, lpn: true, location: true }, orderBy: [{ lot: { receivedAt: "asc" } }, { id: "asc" }] });

async function create(tx: Tx, ctx: Ctx, data: Omit<Parameters<Tx["inventoryAdjustment"]["create"]>[0]["data"], "code" | "requestedAt" | "snapshotTxId">) {
  const number = code("ADJ", (await tx.inventoryAdjustment.count()) + 1);
  return tx.inventoryAdjustment.create({ data: { ...data, code: number, requestedAt: ctx.at, snapshotTxId: await lastTransactionId(tx) } });
}

/** One request per variance line, split over lots only where the record holds several. */
export async function adjustFromCount(ctx: Ctx, countNo: string, reason: string, evidence: string) {
  const user = await actor(ctx, "count.manage");
  needReason(reason);
  return inTx(ctx, async (tx) => {
    const count = (await tx.cycleCount.findUnique({ where: { countNo }, include: { lines: true } })) ?? fail("NOT_FOUND", `There is no count ${countNo}.`);
    if (count.stage !== "SUBMITTED") fail("STATE", "The count has no variance to adjust.");
    if (await tx.inventoryAdjustment.count({ where: { reference: countNo, status: { notIn: ["REJECTED", "REVERSED"] } } })) fail("DUPLICATE", `Adjustments for ${countNo} already exist.`);
    const made: string[] = [];
    for (const line of count.lines) {
      const rows = await balanceRows(tx, line.skuId, line.locationCode);
      const book = rows.reduce((n, b) => n + b.quantity, 0);
      let delta = (line.countedQty ?? book) - book;
      if (!delta) continue;
      const base = { reference: countNo, countLineId: line.id, skuId: line.skuId, locationCode: line.locationCode, reason, evidence: evidence || null, requestedById: user.id, counterId: count.assigneeId };
      if (delta > 0) {
        const at = rows.at(-1);
        const lotId = at?.lotId ?? (await tx.lot.findFirst({ where: { skuId: line.skuId }, orderBy: { receivedAt: "desc" } }))?.id ?? fail("LOT", "The product has no lot to add the gain to.");
        made.push((await create(tx, ctx, { ...base, type: "COUNT_GAIN", lotId, lpnCode: at?.lpn?.code ?? null, stockStatus: at?.status ?? "AVAILABLE", previousQty: at?.quantity ?? 0, newQty: (at?.quantity ?? 0) + delta })).code);
      } else {
        for (const b of rows) {
          const take = Math.min(-delta, b.quantity);
          if (!take) continue;
          made.push((await create(tx, ctx, { ...base, type: "COUNT_LOSS", lotId: b.lotId, lpnCode: b.lpn?.code ?? null, stockStatus: b.status, previousQty: b.quantity, newQty: b.quantity - take })).code);
          delta += take;
          if (!delta) break;
        }
      }
    }
    await audit(tx, user, ctx.at, { action: "ADJUSTMENT_REQUEST", entityType: "Count", entityId: countNo, toState: "Pending approval", quantity: made.length, reason });
    return made;
  });
}

export interface ManualAdjustment {
  type: AdjustmentType;
  /** Count, hold, exception or investigation the change rests on. */
  reference: string;
  skuCode: string;
  locationCode: string;
  lpnCode?: string;
  newQty: number;
  /** Where the stock really is, for a location correction. */
  toLocationCode?: string;
  reason: string;
  evidence: string;
}

export async function requestAdjustment(ctx: Ctx, input: ManualAdjustment) {
  const user = await actor(ctx, "count.manage");
  const reason = needReason(input.reason);
  if (!(input.type in ADJUSTMENT_TYPES)) fail("TYPE", "Choose the adjustment type.");
  if (input.reference.trim().length < 3) fail("REFERENCE", "Name the count or investigation this rests on.");
  if (!input.evidence.trim()) fail("EVIDENCE", "Say what supports the change.");
  return inTx(ctx, async (tx) => {
    const sku = (await tx.sku.findUnique({ where: { code: input.skuCode.trim().toUpperCase() } })) ?? fail("NOT_FOUND", `There is no product ${input.skuCode}.`);
    const location = await locationByCode(tx, input.locationCode.trim().toUpperCase());
    const rows = (await balanceRows(tx, sku.id, location.code)).filter((b) => !input.lpnCode || b.lpn?.code === input.lpnCode.trim().toUpperCase());
    const at = rows[0] ?? fail("NOT_THERE", `The record holds no ${sku.code} at ${location.code}; count it first.`);
    if (!Number.isInteger(input.newQty) || input.newQty < 0 || input.newQty === at.quantity) fail("QUANTITY", `Enter a quantity different from ${at.quantity}.`);
    let to: string | null = null;
    if (input.type === "LOCATION") {
      to = (await locationByCode(tx, (input.toLocationCode ?? "").trim().toUpperCase())).code;
      if (input.newQty > at.quantity) fail("QUANTITY", "A location correction moves part or all of the recorded quantity away.");
    }
    const made = await create(tx, ctx, {
      type: input.type, reference: input.reference.trim(), skuId: sku.id, lotId: at.lotId, locationCode: location.code, lpnCode: at.lpn?.code ?? null,
      toLocationCode: to, stockStatus: at.status, previousQty: at.quantity, newQty: input.newQty, reason, evidence: input.evidence, requestedById: user.id,
    });
    await audit(tx, user, ctx.at, { action: "ADJUSTMENT_REQUEST", entityType: "Adjustment", entityId: made.code, toState: "Pending approval", quantity: input.newQty - at.quantity, reason });
    return made.code;
  });
}

async function finishCount(tx: Tx, ctx: Ctx, reference: string) {
  if (!reference.startsWith("CC-")) return;
  const count = await tx.cycleCount.findUnique({ where: { countNo: reference }, include: { lines: true } });
  if (!count || (await tx.inventoryAdjustment.count({ where: { reference, status: { in: ["PENDING_APPROVAL", "PENDING_RECOUNT", "PENDING_INVESTIGATION"] } } }))) return;
  await tx.cycleCount.update({ where: { id: count.id }, data: { stage: "CLOSED", status: "COMPLETED", closedAt: ctx.at, approvedAt: ctx.at } });
  await clearExceptions(tx, ctx.at, "COUNT_VARIANCE", reference, "Adjustment posted");
  for (const line of count.lines) await clearExceptions(tx, ctx.at, "PICK_SHORTAGE", line.locationCode, `Counted (${reference}) and adjusted`);
  if (count.reference?.startsWith("EX-")) {
    await tx.opsException.updateMany({ where: { id: Number(count.reference.slice(3)) }, data: { resolvedAt: ctx.at, status: "RESOLVED", resolution: `${reference} adjusted` } });
  }
}

/** Approves and posts in one step, or sends the request back for a recount if the stock has moved. */
export async function approveAdjustment(ctx: Ctx, number: string) {
  const user = await actor(ctx, "count.approve");
  await actor(ctx, "inventory.adjust");
  return inTx(ctx, async (tx) => {
    const a = (await tx.inventoryAdjustment.findUnique({ where: { code: number } })) ?? fail("NOT_FOUND", `There is no adjustment ${number}.`);
    if (a.status !== "PENDING_APPROVAL") fail("STATE", a.status === "POSTED" ? `${number} is already posted. It was not posted again.` : `${number} is not waiting for approval.`);
    if (a.requestedById === user.id || a.counterId === user.id) fail("SELF_APPROVAL", "The person who counted or asked for a change cannot approve it.");
    const rows = await balanceRows(tx, a.skuId, a.locationCode);
    const now = rows.find((b) => b.lotId === a.lotId && (b.lpn?.code ?? null) === a.lpnCode && b.status === a.stockStatus);
    const location = await locationByCode(tx, a.locationCode);
    const movedSince = await tx.inventoryTransaction.count({
      where: { id: { gt: a.snapshotTxId }, skuId: a.skuId, OR: [{ fromLocationId: location.id }, { toLocationId: location.id }], NOT: { referenceType: "ADJUSTMENT" } },
    });
    if ((now?.quantity ?? 0) !== a.previousQty || movedSince) {
      await tx.inventoryAdjustment.update({ where: { id: a.id }, data: { status: "PENDING_RECOUNT" } });
      await audit(tx, user, ctx.at, { action: "ADJUSTMENT_STALE", entityType: "Adjustment", entityId: number, fromState: "Pending approval", toState: "Pending recount", reason: "Stock moved after the request" });
      return { posted: false, message: `Stock at ${a.locationCode} has moved since ${number} was raised. Recount before posting.` };
    }
    const lpnId = now?.lpnId ?? (a.lpnCode ? (await tx.lpn.findUnique({ where: { code: a.lpnCode } }))?.id : null) ?? null;
    const delta = a.newQty - a.previousQty;
    const common = { skuId: a.skuId, lotId: a.lotId, quantity: Math.abs(delta), refType: "ADJUSTMENT", refId: a.code, reason: `${ADJUSTMENT_TYPES[a.type as AdjustmentType]}: ${a.reason}`, key: `adj-${a.code}` };
    const status = a.stockStatus as StockStatus;
    let posted;
    if (a.type === "LOCATION") {
      const to = await locationByCode(tx, a.toLocationCode!);
      posted = await move(tx, ctx, { ...common, type: "TRANSFER", fromId: location.id, toId: to.id, fromStatus: status, toStatus: status, lpnId, toLpnId: lpnId });
    } else {
      const outside = await locationByCode(tx, VIRTUAL.ADJUSTMENT);
      posted = await move(tx, ctx, {
        ...common, type: "ADJUSTMENT",
        ...(delta > 0
          ? { fromId: outside.id, toId: location.id, fromStatus: null, toStatus: status, toLpnId: lpnId }
          : { fromId: location.id, toId: outside.id, fromStatus: status, toStatus: null, lpnId }),
      });
    }
    await tx.inventoryAdjustment.update({ where: { id: a.id }, data: { status: "POSTED", approvedById: user.id, approvedAt: ctx.at, postedAt: ctx.at, transactionIds: String(posted.id) } });
    await audit(tx, user, ctx.at, { action: "ADJUSTMENT_POST", entityType: "Adjustment", entityId: number, fromState: String(a.previousQty), toState: String(a.newQty), quantity: delta, reason: a.reason, transactionId: posted.id });
    await finishCount(tx, ctx, a.reference);
    return { posted: true, message: `${number} approved and posted.` };
  });
}

export async function rejectAdjustment(ctx: Ctx, number: string, reason: string) {
  const user = await actor(ctx, "count.approve");
  needReason(reason);
  return inTx(ctx, async (tx) => {
    const a = (await tx.inventoryAdjustment.findUnique({ where: { code: number } })) ?? fail("NOT_FOUND", `There is no adjustment ${number}.`);
    if (!["PENDING_APPROVAL", "PENDING_RECOUNT", "PENDING_INVESTIGATION"].includes(a.status)) fail("STATE", "This request is already decided.");
    await tx.inventoryAdjustment.update({ where: { id: a.id }, data: { status: "REJECTED", rejectedReason: reason, approvedById: user.id, approvedAt: ctx.at } });
    await audit(tx, user, ctx.at, { action: "ADJUSTMENT_REJECT", entityType: "Adjustment", entityId: number, toState: "Rejected", reason });
    await finishCount(tx, ctx, a.reference);
  });
}

export async function reverseAdjustment(ctx: Ctx, number: string, reason: string) {
  const user = await actor(ctx, "inventory.reverse");
  needReason(reason);
  return inTx(ctx, async (tx) => {
    const a = (await tx.inventoryAdjustment.findUnique({ where: { code: number } })) ?? fail("NOT_FOUND", `There is no adjustment ${number}.`);
    if (a.status !== "POSTED") fail("STATE", "Only a posted adjustment can be reversed, once.");
    const reversal = await reverseWithin(tx, { transactionId: Number(a.transactionIds), operatorId: user.id, reason: `Reversal of ${number}: ${reason}`, origin: ctx.origin, occurredAt: ctx.at });
    await tx.inventoryAdjustment.update({ where: { id: a.id }, data: { status: "REVERSED", reversedAt: ctx.at, transactionIds: `${a.transactionIds},${reversal.id}` } });
    await audit(tx, user, ctx.at, { action: "ADJUSTMENT_REVERSE", entityType: "Adjustment", entityId: number, fromState: "Posted", toState: "Reversed", reason, transactionId: reversal.id });
  });
}
