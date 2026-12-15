/**
 * Supplier return authorisations (RMA) and their recovery. A credit note is money and moves no
 * stock. A replacement is an expected delivery that goes through normal receiving.
 */
import { actor, audit, code, fail, inTx, needReason, type Ctx, type Db, type Tx } from "./core";

const claimById = async (tx: Tx | Db, id: number) =>
  (await tx.supplierClaim.findUnique({ where: { id }, include: { lines: true, settlements: true } })) ?? fail("NOT_FOUND", "There is no such claim.");

export const claimValue = (lines: { quantity: number; approvedQty: number; unitCostVnd: number }[]) => ({
  claimed: lines.reduce((n, l) => n + l.quantity * l.unitCostVnd, 0),
  approved: lines.reduce((n, l) => n + l.approvedQty * l.unitCostVnd, 0),
});

export async function submitClaim(ctx: Ctx, id: number, supplierRef: string) {
  const user = await actor(ctx, "claim.manage");
  return inTx(ctx, async (tx) => {
    const c = await claimById(tx, id);
    if (c.status !== "DRAFT") fail("STATE", `${c.code} has already been submitted.`);
    await tx.supplierClaim.update({ where: { id }, data: { status: "AWAITING_RESPONSE", submittedAt: ctx.at, supplierRef: supplierRef.trim() || null } });
    await audit(tx, user, ctx.at, { action: "CLAIM_SUBMIT", entityType: "Claim", entityId: c.code, fromState: "Draft", toState: "Awaiting supplier response", detail: "Recorded here; nothing was sent to the supplier" });
  });
}

/** `approved` gives the approved quantity per claim line; a line that is left out is approved in full. */
export async function recordResponse(ctx: Ctx, id: number, input: { response: string; supplierRef?: string; approved?: Record<number, number> }) {
  const user = await actor(ctx, "claim.manage");
  needReason(input.response);
  return inTx(ctx, async (tx) => {
    const c = await claimById(tx, id);
    if (!["SUBMITTED", "AWAITING_RESPONSE"].includes(c.status)) fail("STATE", "No response is expected for this claim.");
    let approved = 0;
    let claimed = 0;
    for (const line of c.lines) {
      const q = input.approved?.[line.id] ?? line.quantity;
      if (!Number.isInteger(q) || q < 0 || q > line.quantity) fail("QUANTITY", `Approve between 0 and ${line.quantity}.`);
      approved += q;
      claimed += line.quantity;
      await tx.supplierClaimLine.update({ where: { id: line.id }, data: { approvedQty: q } });
    }
    const status = approved === 0 ? "REJECTED" : approved === claimed ? "APPROVED" : "PARTIALLY_APPROVED";
    await tx.supplierClaim.update({ where: { id }, data: { status, respondedAt: ctx.at, response: input.response, supplierRef: input.supplierRef?.trim() || c.supplierRef } });
    await audit(tx, user, ctx.at, { action: "CLAIM_RESPONSE", entityType: "Claim", entityId: c.code, fromState: "Awaiting supplier response", toState: status, quantity: approved, reason: input.response });
  });
}

export async function settleClaim(ctx: Ctx, id: number, input: { type: "CREDIT" | "REPLACEMENT"; reference: string; amountVnd?: number; quantity?: number; lineId?: number }) {
  const user = await actor(ctx, "claim.manage");
  const reference = input.reference.trim().toUpperCase();
  if (reference.length < 3) fail("REFERENCE", "Enter the credit note or replacement reference.");
  return inTx(ctx, async (tx) => {
    const c = await claimById(tx, id);
    if (!["AWAITING_CREDIT", "AWAITING_REPLACEMENT", "PARTIALLY_RESOLVED", "COLLECTED"].includes(c.status)) fail("STATE", "Recovery is recorded after the goods have been collected.");
    if (c.settlements.some((s) => s.reference === reference)) fail("DUPLICATE_SETTLEMENT", `${reference} is already recorded on ${c.code}.`);
    const { approved } = claimValue(c.lines);
    const already = c.settlements.reduce((n, s) => n + s.amountVnd, 0);
    let amount = input.amountVnd ?? 0;
    let quantity = 0;
    let asnNo: string | null = null;
    if (input.type === "REPLACEMENT") {
      const line = c.lines.find((l) => l.id === input.lineId) ?? c.lines.find((l) => l.approvedQty > 0) ?? fail("NOTHING", "No approved line to replace.");
      quantity = input.quantity ?? 0;
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > line.approvedQty) fail("QUANTITY", `Replace 1 to ${line.approvedQty}.`);
      amount = quantity * line.unitCostVnd;
      const sku = await tx.sku.findUniqueOrThrow({ where: { id: line.skuId } });
      asnNo = `ASN-RPL-${String((await tx.inboundOrder.count({ where: { asnNo: { startsWith: "ASN-RPL-" } } })) + 1).padStart(3, "0")}`;
      await tx.inboundOrder.create({
        data: {
          asnNo, poNo: c.code, supplierId: c.supplierId, status: "EXPECTED", expectedAt: new Date(ctx.at.getTime() + 7 * 86_400_000), origin: ctx.origin,
          packaging: "Replacement goods", lines: { create: { skuId: sku.id, expectedQty: quantity, expectedCartons: Math.ceil(quantity / sku.unitsPerCarton), expectedPallets: Math.max(1, Math.ceil(quantity / sku.unitsPerPallet)) } },
        },
      });
    }
    if (!Number.isInteger(amount) || amount <= 0) fail("AMOUNT", "Enter the value in whole đồng.");
    if (already + amount > approved) fail("OVER_SETTLEMENT", `Only ${approved - already} ₫ of the approved value is outstanding.`);
    await tx.claimSettlement.create({ data: { claimId: id, type: input.type, reference, quantity, amountVnd: amount, asnNo, at: ctx.at, userId: user.id } });
    const waiting = input.type === "REPLACEMENT" || c.settlements.some((s) => s.type === "REPLACEMENT");
    const status = already + amount < approved ? "PARTIALLY_RESOLVED" : waiting ? "AWAITING_REPLACEMENT" : "RESOLVED";
    await tx.supplierClaim.update({ where: { id }, data: { status } });
    await audit(tx, user, ctx.at, { action: `CLAIM_${input.type}`, entityType: "Claim", entityId: c.code, toState: status, quantity: quantity || undefined, detail: `${reference}: ${amount} ₫${asnNo ? `, expected on ${asnNo}` : ""}` });
    return { status, asnNo };
  });
}

/** Units of a promised replacement that have actually been received. */
export async function replacementReceived(db: Db, asnNo: string) {
  const sum = await db.inboundPallet.aggregate({ where: { line: { inboundOrder: { asnNo } } }, _sum: { receivedQty: true } });
  return sum._sum.receivedQty ?? 0;
}

export async function closeClaim(ctx: Ctx, id: number) {
  const user = await actor(ctx, "claim.manage");
  return inTx(ctx, async (tx) => {
    const c = await claimById(tx, id);
    if (c.status === "CLOSED") fail("STATE", `${c.code} is already closed.`);
    if (c.status === "AWAITING_REPLACEMENT") {
      for (const s of c.settlements.filter((x) => x.type === "REPLACEMENT")) {
        const got = await replacementReceived(tx, s.asnNo!);
        if (got < s.quantity) fail("REPLACEMENT_OUTSTANDING", `${s.asnNo}: ${got} of ${s.quantity} received. A promised replacement is not stock.`);
      }
    } else if (!["RESOLVED", "REJECTED"].includes(c.status)) fail("STATE", "The claim is not fully resolved.");
    await tx.supplierClaim.update({ where: { id }, data: { status: "CLOSED", closedAt: ctx.at } });
    await audit(tx, user, ctx.at, { action: "CLAIM_CLOSE", entityType: "Claim", entityId: c.code, fromState: c.status, toState: "Closed" });
  });
}

/** A draft for a person to read and send. Nothing leaves this system. */
export function claimNotices(c: { code: string; supplierRef: string | null; status: string; lines: { quantity: number; unitCostVnd: number; approvedQty: number; sku: string }[] }, supplier: string) {
  const goods = c.lines.map((l) => `${l.quantity} × ${l.sku}`).join(", ");
  const value = claimValue(c.lines);
  const sign = "Demonstration warehouse, Sóng Thần";
  return [
    ["New defect notification", `To ${supplier}: defective goods were found: ${goods}. Our reference is ${c.code}. ${sign}`],
    ["RMA request", `To ${supplier}: please authorise the return of ${goods} (claimed value ${value.claimed} ₫), reference ${c.code}. ${sign}`],
    ["Collection request", `To ${supplier}: the goods of ${c.code} (${goods}) are ready for collection at dock O1 after 16:00. ${sign}`],
    ["Overdue collection", `To ${supplier}: the goods of ${c.code} are still waiting in our vendor-return area. Please arrange collection. ${sign}`],
    ["Outstanding credit", `To ${supplier}: credit is outstanding on ${c.code} (approved value ${value.approved} ₫). ${sign}`],
  ] as const;
}

export const claimCode = (n: number) => code("SRMA", n);
