/** Quality inspection, quarantine decisions and final licence plates. */
import { addRtvItem } from "../control/rtv";
import { DEFECT_CATEGORIES, QC_CHECKS, QC_OUTCOMES, refNo, type QcCheck, type QcOutcome } from "../../domain/inbound";
import { actor, audit, fail, locationByCode, needReason, nextLpnCode, QUARANTINE_PLAN, raise, type Ctx } from "./core";
import { postWithin } from "../ledger";
import { createPutawayTask } from "./putaway";

export const holdNo = (id: number) => refNo("QH", id);

export async function startInspection(ctx: Ctx, palletId: number) {
  const user = await actor(ctx, "inventory.hold");
  const p = await ctx.db.inboundPallet.findUniqueOrThrow({ where: { id: palletId } });
  if (!p.receivedAt || p.qcStatus !== "PENDING") fail("STATE", `${p.code} is not waiting for inspection.`);
  const other = await ctx.db.inboundPallet.findFirst({ where: { inspectorId: user.id, qcStatus: "IN_PROGRESS" } });
  if (other) fail("BUSY", `Finish ${other.code} first.`);
  await ctx.db.inboundPallet.update({ where: { id: palletId }, data: { qcStatus: "IN_PROGRESS", qcStartedAt: ctx.at, inspectorId: user.id } });
  await audit(ctx.db, user, ctx.at, { action: "QC_START", entityType: "Pallet", entityId: p.code, fromState: "Pending", toState: "In progress" });
}

export interface InspectionInput {
  outcome: QcOutcome;
  checks: QcCheck[];
  heldQty: number;
  sampled: boolean;
  defectCategory?: string;
  comments?: string;
}

export async function completeInspection(ctx: Ctx, palletId: number, input: InspectionInput) {
  const user = await actor(ctx, "inventory.hold");
  const p = await ctx.db.inboundPallet.findUniqueOrThrow({ where: { id: palletId }, include: { line: { include: { sku: true, inboundOrder: true } } } });
  if (p.qcStatus !== "IN_PROGRESS") fail("STATE", `Start the inspection of ${p.code} first.`);
  if (!(input.outcome in QC_OUTCOMES)) fail("OUTCOME", "Choose an outcome.");
  const total = p.receivedQty!;
  const held = input.outcome === "PASSED" ? 0 : input.outcome === "FAILED" || input.outcome === "INVESTIGATING" ? total : input.heldQty;
  if (!Number.isInteger(held) || held < 0 || held > total) fail("QUANTITY", `The held quantity is between 0 and ${total}.`);
  if (input.outcome === "PARTIAL" && (held === 0 || held === total)) fail("QUANTITY", `A partial result holds between 1 and ${total - 1} units.`);
  if (input.outcome !== "PASSED" && held === 0) fail("QUANTITY", "Enter the quantity to hold.");
  const missing = (Object.keys(QC_CHECKS) as QcCheck[]).filter((c) => !input.checks.includes(c));
  if (input.outcome === "PASSED" && missing.length) fail("CHECKLIST", `A pass needs every check. Missing: ${missing.map((c) => QC_CHECKS[c]).join(", ")}.`);
  if (p.sampleRequired && !input.sampled) fail("SAMPLING", "This pallet is the sample for its SKU and lot. Open and sample it first.");
  if (held > 0) {
    if (!input.defectCategory || !(DEFECT_CATEGORIES as readonly string[]).includes(input.defectCategory)) fail("DEFECT", "Choose a defect category.");
    needReason(input.comments);
  }
  const accepted = total - held;
  const { sku, inboundOrder } = p.line;
  const staging = await locationByCode(ctx.db, p.stagingCode!);
  const quarantine = await locationByCode(ctx.db, "QUAR-01");
  const temporary = await ctx.db.lpn.findUniqueOrThrow({ where: { code: p.code } });
  const reasonText = held ? `${input.defectCategory}: ${input.comments!.trim()}` : "Passed quality inspection";
  const unverified = input.outcome === "INVESTIGATING" || input.outcome === "QUANTITY" || input.outcome === "WRONG_SKU";

  const result = await ctx.db.$transaction(async (tx) => {
    const common = {
      operatorId: user.id, skuId: sku.id, lotId: p.lotId!, fromLocationId: staging.id, fromStatus: "AWAITING_INSPECTION" as const,
      lpnId: temporary.id, referenceType: "ASN", referenceId: inboundOrder.asnNo, origin: ctx.origin, occurredAt: ctx.at,
    };
    let lpnCode: string | null = null;
    let heldLpn: string | null = null;
    if (accepted > 0) {
      lpnCode = await nextLpnCode(tx);
      const lpn = await tx.lpn.create({ data: { code: lpnCode, type: temporary.type, createdAt: ctx.at } });
      await postWithin(tx, { ...common, type: "STATUS_CHANGE", quantity: accepted, toLocationId: staging.id, toStatus: "AWAITING_PUTAWAY", toLpnId: lpn.id, reason: "Passed quality inspection", idempotencyKey: `qc-pass-${p.code}` });
    }
    if (held > 0) {
      heldLpn = await nextLpnCode(tx);
      const lpn = await tx.lpn.create({ data: { code: heldLpn, type: temporary.type, createdAt: ctx.at } });
      await postWithin(tx, { ...common, type: "STATUS_CHANGE", quantity: held, toLocationId: quarantine.id, toStatus: "HOLD", toLpnId: lpn.id, reason: reasonText, idempotencyKey: `qc-hold-${p.code}` });
      await tx.qualityHold.create({
        data: {
          lpnCode: heldLpn, skuCode: sku.code, quantity: held, reason: reasonText, condition: unverified ? "UNVERIFIED" : "DAMAGED", openedAt: ctx.at,
          origin: "INBOUND_QC", skuId: sku.id, lotId: common.lotId,
          status: input.outcome === "INVESTIGATING" ? "INVESTIGATING" : "OPEN", defectCategory: input.defectCategory, inspectorId: user.id, palletCode: p.code, supplierId: inboundOrder.supplierId,
        },
      });
    }
    await tx.inboundPallet.update({
      where: { id: p.id },
      data: {
        qcStatus: input.outcome, qcCompletedAt: ctx.at, inspectedQty: total, acceptedQty: accepted, heldQty: held, checklist: input.checks.join(","),
        sampled: input.sampled, defectCategory: held ? input.defectCategory : null, reasonCode: held ? input.outcome : null, comments: input.comments?.trim() || null,
        lpnCode: lpnCode ?? heldLpn, stagingCode: accepted > 0 ? p.stagingCode : null,
      },
    });
    await audit(tx, user, ctx.at, {
      action: "QC_COMPLETE", entityType: "Pallet", entityId: p.code, fromState: "In progress", toState: QC_OUTCOMES[input.outcome], quantity: total,
      reason: held ? reasonText : undefined, detail: `${accepted} accepted${lpnCode ? ` on ${lpnCode}` : ""}, ${held} held${heldLpn ? ` on ${heldLpn}` : ""}`,
    });
    return { lpnCode, heldLpn };
  });

  if (held > 0) {
    await raise(ctx, { kind: "QC_FAIL", severity: "critical", entity: result.heldLpn!, href: "/inbound/quarantine", detail: `${held} of ${sku.code} held: ${reasonText}` });
    const inQuarantine = await ctx.db.inventoryBalance.count({ where: { location: { code: "QUAR-01" } } });
    if (inQuarantine > QUARANTINE_PLAN) await raise(ctx, { kind: "QUARANTINE_FULL", severity: "high", entity: "QUAR-01", href: "/inbound/quarantine", detail: `${inQuarantine} holding units in an area planned for ${QUARANTINE_PLAN} pallet positions.` });
  }
  if (result.lpnCode) await createPutawayTask(ctx, result.lpnCode);
  return result;
}

export type Resolution = "RELEASE" | "PARTIAL_RELEASE" | "REPACK" | "ESCALATE" | "DEFECTIVE" | "RTV";

export async function resolveHold(ctx: Ctx, holdId: number, action: Resolution, reason: string, quantity?: number) {
  const user = await actor(ctx, "inventory.hold");
  needReason(reason);
  const hold = await ctx.db.qualityHold.findUniqueOrThrow({ where: { id: holdId } });
  if (hold.closedAt) fail("STATE", `${holdNo(holdId)} is already closed.`);
  if (hold.origin === "CUSTOMER_RETURN") fail("RETURN_INSPECTION", "Returned goods are decided in the return inspection, with its checklist.");
  const record = (to: string, extra: { quantity?: number; detail?: string } = {}) =>
    audit(ctx.db, user, ctx.at, { action: `HOLD_${action}`, entityType: "Hold", entityId: holdNo(holdId), fromState: hold.status, toState: to, reason, ...extra });

  if (action === "REPACK" || action === "ESCALATE" || action === "DEFECTIVE") {
    const status = action === "REPACK" ? "REPACK" : action === "ESCALATE" ? "ESCALATED" : "DEFECTIVE";
    await ctx.db.qualityHold.update({ where: { id: holdId }, data: { status, disposition: reason, ...(action === "DEFECTIVE" && { condition: "DAMAGED" }) } });
    await record(status);
    return;
  }
  if (action !== "RTV" && hold.status === "DEFECTIVE") fail("DEFECTIVE", "Goods confirmed defective cannot be released.");

  const balance =
    (await ctx.db.inventoryBalance.findFirst({ where: { lpn: { code: hold.lpnCode! }, status: "HOLD" }, include: { lpn: true } })) ??
    fail("NOT_FOUND", `No held stock on ${hold.lpnCode}.`);
  const qty = action === "PARTIAL_RELEASE" ? (quantity ?? 0) : balance.quantity;
  if (!Number.isInteger(qty) || qty <= 0 || qty > balance.quantity || (action === "PARTIAL_RELEASE" && qty === balance.quantity)) {
    fail("QUANTITY", `Release between 1 and ${balance.quantity - 1} units, or release all.`);
  }
  const target = await locationByCode(ctx.db, action === "RTV" ? "RTV-01" : "QUAR-01");

  const releasedLpn = await ctx.db.$transaction(async (tx) => {
    let toLpnId = balance.lpnId!;
    let code = balance.lpn!.code;
    if (action === "PARTIAL_RELEASE") {
      code = await nextLpnCode(tx);
      toLpnId = (await tx.lpn.create({ data: { code, type: balance.lpn!.type, createdAt: ctx.at } })).id;
    }
    await postWithin(tx, {
      type: "STATUS_CHANGE", operatorId: user.id, skuId: balance.skuId, lotId: balance.lotId, quantity: qty, fromLocationId: balance.locationId,
      toLocationId: target.id, fromStatus: "HOLD", toStatus: action === "RTV" ? "RTV" : "AWAITING_PUTAWAY", lpnId: balance.lpnId, toLpnId,
      reason, referenceType: "ASN", referenceId: hold.palletCode ?? hold.lpnCode, origin: ctx.origin, occurredAt: ctx.at,
    });
    const rest = balance.quantity - qty;
    await tx.qualityHold.update({
      where: { id: holdId },
      data: rest
        ? { quantity: rest, disposition: `${qty} released: ${reason}` }
        : { closedAt: ctx.at, status: action === "RTV" ? "RTV_PENDING" : "RELEASED", disposition: reason },
    });
    // The vendor-return register and the supplier claim follow the stock.
    if (action === "RTV" && (hold.supplierId ?? (await tx.sku.findUnique({ where: { code: hold.skuCode } }))?.supplierId)) {
      await addRtvItem(tx, ctx, holdId);
      await tx.rtvItem.update({ where: { holdId }, data: { status: "IN_RTV", transferredAt: ctx.at, lpnCode: code } });
      await tx.task.updateMany({ where: { referenceType: "RTV", lpnCode: hold.lpnCode }, data: { status: "DONE", completedAt: ctx.at } });
    }
    if (action !== "RTV" && hold.palletCode) {
      await tx.inboundPallet.updateMany({ where: { code: hold.palletCode }, data: { heldQty: { decrement: qty }, acceptedQty: { increment: qty }, availableAt: null } });
    }
    return code;
  });

  if (action === "PARTIAL_RELEASE") await record(hold.status, { quantity: qty, detail: `${qty} released on ${releasedLpn}` });
  else {
    await record(action === "RTV" ? "RTV_PENDING" : "RELEASED", { quantity: qty });
    await ctx.db.opsException.updateMany({ where: { entity: hold.lpnCode!, kind: "QC_FAIL", resolvedAt: null }, data: { resolvedAt: ctx.at, resolution: reason } });
  }
  if (action !== "RTV") {
    const task = await createPutawayTask(ctx, releasedLpn);
    await ctx.db.task.update({ where: { id: task.id }, data: { referenceType: "Pallet", referenceId: hold.palletCode } });
  }
}
