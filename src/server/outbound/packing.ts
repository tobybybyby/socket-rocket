/** Packing with weight verification, and the final quality check before staging. */
import { UNAVAILABLE } from "../../domain/control";
import { QC_RESULTS, weightCheck, type QcResult } from "../../domain/outbound";
import { actor, audit, fail, inTx, locationByCode, move, raise, refreshOrder, settle, tolerance, type Ctx, type Tx } from "./core";
import { reallocateLine } from "./orders";

async function unitByCode(tx: Tx, code: string) {
  return (
    (await tx.handlingUnit.findUnique({ where: { code }, include: { items: true, order: true } })) ??
    fail("NOT_FOUND", `There is no handling unit ${code}.`)
  );
}

async function itemWeights(tx: Tx, items: { skuId: number; quantity: number }[]) {
  const skus = new Map((await tx.sku.findMany({ where: { id: { in: items.map((i) => i.skuId) } } })).map((s) => [s.id, s]));
  return items.map((i) => ({ quantity: i.quantity, unitWeightKg: skus.get(i.skuId)!.unitWeightKg }));
}

/** The packer's count of one product in the carton. A count below the pick shows as missing. */
export async function setItemCount(ctx: Ctx, code: string, itemId: number, count: number) {
  const user = await actor(ctx, "inventory.pack");
  return inTx(ctx, async (tx) => {
    const unit = await unitByCode(tx, code);
    const item = unit.items.find((i) => i.id === itemId) ?? fail("NOT_FOUND", "That line is not in this carton.");
    if (unit.status !== "PICKED") fail("STATE", "The carton is not at packing.");
    if (!Number.isInteger(count) || count < 0 || count > item.quantity) fail("QUANTITY", `Count between 0 and ${item.quantity}. An excess cannot be confirmed: take it out of the carton.`);
    await tx.handlingUnitItem.update({ where: { id: itemId }, data: { confirmedQty: count } });
    await audit(tx, user, ctx.at, { action: "PACK_COUNT", entityType: "Carton", entityId: code, quantity: count, detail: `of ${item.quantity}` });
  });
}

/** Records a scale reading. A carton outside tolerance stays at packing with an open exception. */
export async function weigh(ctx: Ctx, code: string, input: { measuredKg: number; manualReason?: string }) {
  const user = await actor(ctx, "inventory.pack");
  return inTx(ctx, async (tx) => {
    const unit = await unitByCode(tx, code);
    if (unit.status !== "PICKED" || unit.kind !== "CARTON") fail("STATE", "Only a picked carton is weighed at packing.");
    if (!(input.measuredKg > 0)) fail("QUANTITY", "Enter the weight the scale shows.");
    // With every packing scale out, a weight may only be recorded as an authorised alternative verification.
    const scales = await tx.equipment.findMany({ where: { type: "Packing scale" } });
    if (scales.length && scales.every((e) => UNAVAILABLE.includes(e.status))) {
      await actor({ ...ctx, db: tx as Ctx["db"] }, "outbound.supervise");
      if ((input.manualReason?.trim().length ?? 0) < 5) fail("SCALE_UNAVAILABLE", "The packing scales are unavailable. A supervisor records how the carton was verified instead.");
      await audit(tx, user, ctx.at, { action: "ALTERNATIVE_VERIFICATION", entityType: "Carton", entityId: code, reason: input.manualReason });
    }
    const limit = await tolerance(tx);
    const check = weightCheck(await itemWeights(tx, unit.items), unit.tareKg, input.measuredKg, limit);
    const countedShort = unit.items.some((i) => i.confirmedQty !== null && i.confirmedQty < i.quantity);
    let result = check.result;
    if (result === "MANUAL" && (input.manualReason?.trim().length ?? 0) >= 5) result = "PASS";
    if (result === "PASS" && countedShort) result = "FAIL";
    await tx.handlingUnit.update({
      where: { id: unit.id },
      data: {
        measuredKg: input.measuredKg, expectedKg: check.expectedKg, deviationPct: check.deviationPct,
        packStartedAt: unit.packStartedAt ?? ctx.at, packedById: user.id,
        firstPass: unit.firstPass ?? result === "PASS",
      },
    });
    await audit(tx, user, ctx.at, {
      action: "PACK_WEIGH", entityType: "Carton", entityId: code, quantity: Math.round(input.measuredKg * 1000),
      detail: `${input.measuredKg.toFixed(2)} kg measured, ${check.expectedKg?.toFixed(2) ?? "unknown"} kg expected: ${result}`, reason: input.manualReason,
    });
    if (result === "FAIL") {
      await raise({ ...ctx, db: tx as Ctx["db"] }, {
        kind: "WEIGHT_DISCREPANCY", severity: "high", entity: code, href: `/packing/station?unit=${code}`,
        detail: countedShort ? "An item is missing from the carton." : `${check.deviationPct!.toFixed(1)}% from the expected weight (limit ${limit}%). Recount the carton.`,
      });
    }
    if (result === "PASS") await settle(tx, ctx.at, "WEIGHT_DISCREPANCY", code, "Verified weight within tolerance");
    return { result, expectedKg: check.expectedKg, deviationPct: check.deviationPct };
  });
}

/** Seals the carton, prints its label and moves the stock to the packing station. */
export async function completePacking(ctx: Ctx, code: string, input: { sealNo: string; station?: string }) {
  const user = await actor(ctx, "inventory.pack");
  return inTx(ctx, async (tx) => {
    const unit = await unitByCode(tx, code);
    if (unit.status !== "PICKED" || unit.kind !== "CARTON") fail("STATE", "The carton is not waiting at packing.");
    if (!unit.order) fail("STATE", "The carton has no order.");
    if (unit.measuredKg === null) fail("NOT_WEIGHED", "Weigh the carton first.");
    const open = await tx.opsException.count({ where: { kind: "WEIGHT_DISCREPANCY", entity: code, resolvedAt: null } });
    if (open) fail("WEIGHT", "The weight is outside tolerance. Recount, correct and weigh again.");
    if (!input.sealNo.trim()) fail("SEAL", "Enter the seal number.");
    const station = await locationByCode(tx, input.station || "PACK-1");
    const lpn = await tx.lpn.findUniqueOrThrow({ where: { code } });
    const balances = await tx.inventoryBalance.findMany({ where: { lpnId: lpn.id, status: "PICKED" } });
    for (const b of balances) {
      await move(tx, ctx, {
        type: "PACK", skuId: b.skuId, lotId: b.lotId, quantity: b.quantity, fromId: b.locationId, toId: station.id,
        fromStatus: "PICKED", toStatus: "AWAITING_STAGING", lpnId: lpn.id, toLpnId: lpn.id, refType: "SO", refId: unit.order.orderNo,
      });
    }
    for (const item of unit.items) {
      if (item.lineId) await tx.outboundLine.update({ where: { id: item.lineId }, data: { packedQty: { increment: item.quantity } } });
    }
    const cartons = await tx.handlingUnit.findMany({ where: { orderId: unit.orderId, kind: "CARTON", status: { not: "HELD" } }, orderBy: { id: "asc" } });
    await tx.handlingUnit.update({
      where: { id: unit.id },
      data: {
        status: "PACKED", sealNo: input.sealNo.trim(), packedAt: ctx.at, labelAt: ctx.at,
        cartonNo: cartons.findIndex((c) => c.id === unit.id) + 1, cartonCount: cartons.length,
      },
    });
    await audit(tx, user, ctx.at, { action: "PACK_COMPLETE", entityType: "Carton", entityId: code, detail: `seal ${input.sealNo.trim()}` });
    await refreshOrder(tx, unit.orderId!, ctx.at);
  });
}

/** Units that the final check may look at: packed cartons, and whole cartons, coils, pallets and kits. */
export const awaitingQc = (u: { status: string; kind: string }) => u.status === "PACKED" || (u.status === "PICKED" && u.kind !== "CARTON");

export async function finalQc(ctx: Ctx, code: string, result: QcResult, input: { note?: string; origin?: string } = {}) {
  const user = await actor(ctx, "inventory.pack", "inventory.hold");
  if (result === "DAMAGED") await actor(ctx, "inventory.hold");
  return inTx(ctx, async (tx) => {
    const unit = await unitByCode(tx, code);
    if (!awaitingQc(unit)) fail("STATE", "This unit is not waiting for the final check.");
    if (result !== "PASSED" && (input.note?.trim().length ?? 0) < 5) fail("REASON_REQUIRED", "Describe what is wrong (at least 5 characters).");
    const orderId = unit.orderId!;
    await audit(tx, user, ctx.at, { action: "FINAL_QC", entityType: "Carton", entityId: code, toState: QC_RESULTS[result], reason: input.note });

    if (result === "PASSED") {
      // Whole cartons, coils, pallets and kits count as packed when they pass.
      if (unit.status === "PICKED") {
        for (const item of unit.items) {
          if (item.lineId) await tx.outboundLine.update({ where: { id: item.lineId }, data: { packedQty: { increment: item.quantity } } });
        }
      }
      await tx.handlingUnit.update({ where: { id: unit.id }, data: { status: "CHECKED", qcOutcome: result, qcAt: ctx.at } });
      await settle(tx, ctx.at, "QC_REJECT", code, "Passed on re-check");
    } else if (result === "DAMAGED") {
      const origin = input.origin || "Unknown, under investigation";
      const quarantine = await locationByCode(tx, "QUAR-01");
      const lpn = await tx.lpn.findUniqueOrThrow({ where: { code: code.split(".")[0] } });
      const reason = `Damaged at final check: ${input.note}`;
      for (const b of await tx.inventoryBalance.findMany({ where: { lpnId: lpn.id, status: { in: ["PICKED", "AWAITING_STAGING"] } }, include: { sku: true } })) {
        await move(tx, ctx, {
          type: "STATUS_CHANGE", skuId: b.skuId, lotId: b.lotId, quantity: b.quantity, fromId: b.locationId, toId: quarantine.id,
          fromStatus: b.status, toStatus: "HOLD", lpnId: lpn.id, toLpnId: lpn.id, refType: "SO", refId: unit.order!.orderNo, reason,
        });
        await tx.qualityHold.create({
          data: { lpnCode: lpn.code, skuCode: b.sku.code, quantity: b.quantity, reason, condition: "DAMAGED", openedAt: ctx.at, defectCategory: origin },
        });
      }
      await tx.handlingUnit.update({ where: { id: unit.id }, data: { status: "HELD", qcOutcome: result, qcAt: ctx.at } });
      for (const item of unit.items) {
        if (!item.lineId) continue;
        await tx.outboundLine.update({
          where: { id: item.lineId },
          data: { allocatedQty: { decrement: item.quantity }, pickedQty: { decrement: item.quantity }, packedQty: unit.status === "PACKED" ? { decrement: item.quantity } : undefined },
        });
        await reallocateLine(tx, ctx, item.lineId);
      }
    } else {
      // Sent back: a packed carton is opened again and weighed afresh.
      const reopen = unit.status === "PACKED" && result !== "SUPERVISOR";
      if (reopen) {
        const lpn = await tx.lpn.findUniqueOrThrow({ where: { code } });
        const conveyor = await locationByCode(tx, "PL-CONV");
        for (const b of await tx.inventoryBalance.findMany({ where: { lpnId: lpn.id, status: "AWAITING_STAGING" } })) {
          await move(tx, { ...ctx }, {
            type: "PACK", skuId: b.skuId, lotId: b.lotId, quantity: b.quantity, fromId: b.locationId, toId: conveyor.id,
            fromStatus: "AWAITING_STAGING", toStatus: "PICKED", lpnId: lpn.id, toLpnId: lpn.id, refType: "SO", refId: unit.order!.orderNo,
          });
        }
        for (const item of unit.items) {
          if (item.lineId) await tx.outboundLine.update({ where: { id: item.lineId }, data: { packedQty: { decrement: item.quantity } } });
        }
      }
      await tx.handlingUnit.update({
        where: { id: unit.id },
        data: { status: reopen ? "PICKED" : unit.status, qcOutcome: result, measuredKg: reopen ? null : unit.measuredKg, firstPass: false, packedAt: reopen ? null : unit.packedAt },
      });
      await raise({ ...ctx, db: tx as Ctx["db"] }, { kind: "QC_REJECT", severity: "high", entity: code, href: "/packing/qc", detail: `${QC_RESULTS[result]}: ${input.note}` });
    }
    await refreshOrder(tx, orderId, ctx.at);
  });
}

/** Passes every whole carton, coil, pallet and kit of an order in one confirmation. */
export async function passWholeUnits(ctx: Ctx, orderNo: string) {
  const units = await ctx.db.handlingUnit.findMany({ where: { order: { orderNo }, status: "PICKED", kind: { not: "CARTON" } } });
  for (const u of units) await finalQc(ctx, u.code, "PASSED");
  return units.length;
}
