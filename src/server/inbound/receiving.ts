/** Receiving confirmation: the moment an unloaded pallet becomes stock (not yet available). */
import { VIRTUAL } from "../../domain/movements";
import { actor, audit, fail, freeStaging, locationByCode, needReason, raise, type Ctx } from "./core";
import { postWithin } from "../ledger";

export interface ReceiveInput {
  /** Scanned or typed product code or barcode. */
  sku: string;
  lotNo: string;
  quantity: number;
  stagingCode?: string;
  packagingOk: boolean;
}

export async function receivePallet(ctx: Ctx, palletId: number, input: ReceiveInput) {
  const user = await actor(ctx, "inventory.receive");
  const pallet = await ctx.db.inboundPallet.findUniqueOrThrow({
    where: { id: palletId },
    include: { line: { include: { sku: true, inboundOrder: true } } },
  });
  // A repeated confirmation changes nothing.
  if (pallet.receivedAt) return pallet;
  const { sku, inboundOrder: asn } = pallet.line;
  const scanned = input.sku.trim().toUpperCase();
  if (scanned !== sku.code && scanned !== sku.barcode) {
    await raise(ctx, { kind: "WRONG_SKU", severity: "high", entity: pallet.code, href: `/inbound/pallet/${pallet.code}`, detail: `Scanned ${scanned}; the ASN line is ${sku.code}.` });
    fail("WRONG_SKU", `Scanned ${scanned}, but ${pallet.code} should hold ${sku.code}. Check the goods.`);
  }
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) fail("QUANTITY", "Count whole units above zero.");
  if (input.quantity > sku.unitsPerPallet) fail("OVER_PALLET", `A full pallet of ${sku.code} is ${sku.unitsPerPallet}. Receive that and repalletise the rest.`);
  const lotNo = input.lotNo.trim().toUpperCase();
  if (!lotNo) fail("LOT", "Record the lot number.");
  if (!input.packagingOk) fail("PACKAGING", "Confirm the packaging check. Damage is recorded at quality inspection.");

  let stagingCode = pallet.stagingCode!;
  if (input.stagingCode && input.stagingCode.trim().toUpperCase() !== stagingCode) {
    const wanted = input.stagingCode.trim().toUpperCase();
    if (!(await freeStaging(ctx.db)).some((s) => s.code === wanted)) fail("OCCUPIED", `${wanted} is not a free staging position.`);
    stagingCode = wanted;
  }
  const weightKg = input.quantity * sku.unitWeightKg;
  const [supplier, spot] = await Promise.all([locationByCode(ctx.db, VIRTUAL.SUPPLIER), locationByCode(ctx.db, stagingCode)]);

  return ctx.db.$transaction(async (tx) => {
    const lot = await tx.lot.upsert({
      where: { skuId_lotNo: { skuId: sku.id, lotNo } },
      create: { skuId: sku.id, lotNo, receivedAt: ctx.at },
      update: {},
    });
    const lpn = await tx.lpn.create({ data: { code: pallet.code, type: sku.family === "WIRE" ? "REEL_PALLET" : "PALLET", createdAt: ctx.at } });
    const movement = await postWithin(tx, {
      type: "RECEIPT", operatorId: user.id, skuId: sku.id, lotId: lot.id, quantity: input.quantity,
      fromLocationId: supplier.id, toLocationId: spot.id, fromStatus: null, toStatus: "AWAITING_INSPECTION", toLpnId: lpn.id,
      referenceType: "ASN", referenceId: asn.asnNo, idempotencyKey: `receipt-${pallet.code}`, origin: ctx.origin, occurredAt: ctx.at,
    });
    // One pallet of each SKU and lot on an ASN is opened and sampled.
    const already = await tx.inboundPallet.count({ where: { sampleRequired: true, lotId: lot.id, line: { inboundOrderId: asn.id } } });
    const updated = await tx.inboundPallet.update({
      where: { id: pallet.id },
      data: { receivedQty: input.quantity, cartons: Math.ceil(input.quantity / sku.unitsPerCarton), weightKg, lotId: lot.id, lpnCode: lpn.code, stagingCode, receivedAt: ctx.at, sampleRequired: already === 0 },
    });
    await tx.inboundOrder.update({ where: { id: asn.id }, data: { status: asn.status === "COMPLETED" ? "COMPLETED" : "IN_PROGRESS" } });
    await audit(tx, user, ctx.at, { action: "RECEIVE", entityType: "Pallet", entityId: pallet.code, fromState: "Unloaded", toState: "Awaiting QC", quantity: input.quantity, transactionId: movement.id, detail: `${sku.code} lot ${lotNo} at ${stagingCode}` });
    return updated;
  });
}

/** Splits a received, uninspected pallet, keeping the link from the new pallet to its source. */
export async function repalletise(ctx: Ctx, palletId: number, quantity: number, reason: string) {
  const user = await actor(ctx, "inventory.receive");
  needReason(reason);
  const source = await ctx.db.inboundPallet.findUniqueOrThrow({ where: { id: palletId }, include: { line: { include: { sku: true } } } });
  if (!source.receivedAt || source.qcStatus !== "PENDING") fail("STATE", "Only a received pallet waiting for inspection can be split.");
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity >= source.receivedQty!) fail("QUANTITY", `Move between 1 and ${source.receivedQty! - 1} units.`);
  const [spot] = await freeStaging(ctx.db);
  if (!spot) fail("STAGING_FULL", "No free staging position for the new pallet.");
  const { sku } = source.line;
  const from = await locationByCode(ctx.db, source.stagingCode!);
  const sourceLpn = await ctx.db.lpn.findUniqueOrThrow({ where: { code: source.lpnCode! } });
  const code = `${source.code}-${(await ctx.db.inboundPallet.count({ where: { parentId: source.id } })) + 1}`;

  return ctx.db.$transaction(async (tx) => {
    const lpn = await tx.lpn.create({ data: { code, type: sourceLpn.type, createdAt: ctx.at } });
    await postWithin(tx, {
      type: "TRANSFER", operatorId: user.id, skuId: sku.id, lotId: source.lotId!, quantity, fromLocationId: from.id, toLocationId: spot.id,
      fromStatus: "AWAITING_INSPECTION", toStatus: "AWAITING_INSPECTION", lpnId: sourceLpn.id, toLpnId: lpn.id, reason,
      referenceType: "ASN", referenceId: source.lpnCode, origin: ctx.origin, occurredAt: ctx.at,
    });
    const child = await tx.inboundPallet.create({
      data: {
        code, lineId: source.lineId, visitId: source.visitId, parentId: source.id, stagingCode: spot.code, plannedQty: quantity, receivedQty: quantity,
        cartons: Math.ceil(quantity / sku.unitsPerCarton), weightKg: quantity * sku.unitWeightKg, lotId: source.lotId, lpnCode: code,
        unloadedAt: ctx.at, receivedAt: source.receivedAt,
      },
    });
    const left = source.receivedQty! - quantity;
    await tx.inboundPallet.update({ where: { id: source.id }, data: { receivedQty: left, cartons: Math.ceil(left / sku.unitsPerCarton), weightKg: left * sku.unitWeightKg } });
    await audit(tx, user, ctx.at, { action: "REPALLETISE", entityType: "Pallet", entityId: source.code, quantity, reason, detail: `New pallet ${code} at ${spot.code}` });
    return child;
  });
}
