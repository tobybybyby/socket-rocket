/**
 * Customer returns: request, approval, collection, gate, receipt at I3. Requesting or approving a
 * return posts nothing. Stock enters the building only for what is counted at receipt, and it
 * enters on hold.
 */
import { RETURN_DONE, RETURN_TYPES, type ReturnType_ } from "../../domain/control";
import { VIRTUAL } from "../../domain/movements";
import { actor, audit, code, fail, inTx, locationByCode, move, needReason, newLpn, raise, type Ctx, type Db, type Tx } from "./core";

const AFTER_ACCEPTANCE: ReturnType_[] = ["AFTER_DELIVERY", "WRONG_PRODUCT", "EXCESS", "PACKAGING", "DEFECTIVE", "COMMERCIAL"];
export const I3 = "DOCK-I3";

const byNo = async (tx: Tx | Db, returnNo: string) =>
  (await tx.returnOrder.findUnique({ where: { rmaNo: returnNo }, include: { lines: true, customer: true } })) ?? fail("NOT_FOUND", `There is no return ${returnNo}.`);

/** Units of one order line that may still be claimed, apart for refused and accepted goods. */
export async function eligibility(db: Tx | Db, orderLineId: number) {
  const line = (await db.outboundLine.findUnique({ where: { id: orderLineId } })) ?? fail("NOT_FOUND", "There is no such order line.");
  const claimed = await db.returnLine.findMany({ where: { orderLineId, returnOrder: { stage: { notIn: ["REJECTED", "CANCELLED"] } } } });
  const used = (rejected: boolean) => claimed.filter((c) => c.rejected === rejected).reduce((n, c) => n + Math.max(c.requestedQty, c.receivedQty), 0);
  return { rejected: Math.max(0, line.rejectedQty - used(true)), accepted: Math.max(0, line.deliveredQty - used(false)), line };
}

async function originalLot(tx: Tx, orderLineId: number) {
  const item = await tx.handlingUnitItem.findFirst({ where: { lineId: orderLineId }, include: { unit: true }, orderBy: { id: "asc" } });
  return item ? { lotId: item.lotId, unitCode: item.unit.code } : { lotId: null, unitCode: null };
}

export async function createReturn(
  ctx: Ctx,
  input: { orderNo: string; returnType: string; reason: string; lines: { orderLineId: number; quantity: number }[]; expectedAt?: Date | null; carrierName?: string },
) {
  const user = await actor(ctx, "returns.manage", "returns.approve");
  if (!(input.returnType in RETURN_TYPES)) fail("TYPE", "Choose the kind of return.");
  const reason = needReason(input.reason);
  return inTx(ctx, async (tx) => {
    const order = await tx.outboundOrder.findUnique({ where: { orderNo: input.orderNo }, include: { lines: { include: { sku: true } }, shipment: true } });
    if (!order?.dispatchedAt) fail("NOT_DELIVERED", `${input.orderNo} has not been dispatched; cancel or change the order instead.`);
    const wanted = input.lines.filter((l) => l.quantity > 0);
    if (!wanted.length) fail("QUANTITY", "Enter the quantity to return.");
    const rejected = !AFTER_ACCEPTANCE.includes(input.returnType as ReturnType_);
    const rows: { orderLineId: number; skuId: number; rejected: boolean; requestedQty: number; lotId: number | null; unitCode: string | null }[] = [];
    for (const want of wanted) {
      const line = order.lines.find((l) => l.id === want.orderLineId) ?? fail("NOT_FOUND", "That line belongs to another order.");
      const can = await eligibility(tx, line.id);
      const limit = rejected ? can.rejected : can.accepted;
      if (!Number.isInteger(want.quantity) || want.quantity > limit) {
        fail("OVER_RETURN", `${line.sku.code}: at most ${limit} ${rejected ? "refused" : "accepted"} units can still be returned.`);
      }
      rows.push({ orderLineId: line.id, skuId: line.skuId, rejected, requestedQty: want.quantity, ...(await originalLot(tx, line.id)) });
    }
    const returnNo = code("RMA", (await tx.returnOrder.count()) + 1);
    await tx.returnOrder.create({
      data: {
        rmaNo: returnNo, customerId: order.customerId, status: "EXPECTED", reason, returnType: input.returnType, stage: "PENDING_APPROVAL",
        createdAt: ctx.at, origin: ctx.origin, orderNo: order.orderNo, shipmentNo: order.shipment?.shipmentNo, requestedById: user.id,
        expectedAt: input.expectedAt ?? null, carrierName: input.carrierName || null,
        detail: order.lines.flatMap((l) => rows.filter((r) => r.orderLineId === l.id).map((r) => `${l.sku.code} × ${r.requestedQty}`)).join(", "),
        lines: { create: rows },
      },
    });
    await audit(tx, user, ctx.at, { action: "RETURN_REQUEST", entityType: "Return", entityId: returnNo, toState: "Pending approval", quantity: rows.reduce((n, r) => n + r.requestedQty, 0), reason });
    return returnNo;
  });
}

export async function approveReturn(ctx: Ctx, returnNo: string, quantities?: Record<number, number>) {
  const user = await actor(ctx, "returns.approve");
  return inTx(ctx, async (tx) => {
    const r = await byNo(tx, returnNo);
    if (!["REQUESTED", "PENDING_APPROVAL", "APPROVED"].includes(r.stage) || r.approvedAt) fail("STATE", `${returnNo} has already been decided.`);
    let total = 0;
    for (const line of r.lines) {
      const q = quantities?.[line.id] ?? line.requestedQty;
      if (!Number.isInteger(q) || q < 0 || q > line.requestedQty) fail("QUANTITY", `Approve between 0 and ${line.requestedQty}.`);
      total += q;
      await tx.returnLine.update({ where: { id: line.id }, data: { approvedQty: q } });
    }
    if (!total) fail("QUANTITY", "Approve at least one unit, or refuse the return.");
    await tx.returnOrder.update({ where: { id: r.id }, data: { stage: "APPROVED", approvedAt: ctx.at, approvedById: user.id } });
    await audit(tx, user, ctx.at, { action: "RETURN_APPROVE", entityType: "Return", entityId: returnNo, fromState: r.stage, toState: "Approved", quantity: total });
  });
}

export async function refuseReturn(ctx: Ctx, returnNo: string, reason: string, cancel = false) {
  const user = await actor(ctx, cancel ? "returns.manage" : "returns.approve");
  needReason(reason);
  return inTx(ctx, async (tx) => {
    const r = await byNo(tx, returnNo);
    if (RETURN_DONE.includes(r.stage) || r.lines.some((l) => l.receivedQty > 0)) fail("STATE", "Goods are already here or the return is closed.");
    const stage = cancel ? "CANCELLED" : "REJECTED";
    await tx.returnOrder.update({ where: { id: r.id }, data: { stage, status: "CANCELLED", rejectedReason: reason, closedAt: ctx.at } });
    await tx.dockAppointment.updateMany({ where: { returnId: r.id, status: "BOOKED" }, data: { status: "CANCELLED" } });
    await audit(tx, user, ctx.at, { action: cancel ? "RETURN_CANCEL" : "RETURN_REFUSE", entityType: "Return", entityId: returnNo, fromState: r.stage, toState: stage, reason });
  });
}

/** Books a 45-minute slot at I3 for the collected goods. */
export async function arrangeCollection(ctx: Ctx, returnNo: string, at: Date, carrierName: string) {
  const user = await actor(ctx, "returns.manage", "returns.approve");
  return inTx(ctx, async (tx) => {
    const r = await byNo(tx, returnNo);
    if (!["APPROVED", "AWAITING_COLLECTION"].includes(r.stage)) fail("STATE", "Approve the return first.");
    const end = new Date(at.getTime() + 45 * 60_000);
    const clash = await tx.dockAppointment.findFirst({ where: { dockCode: I3, status: "BOOKED", returnId: { not: r.id }, startsAt: { lt: end }, endsAt: { gt: at } } });
    if (clash) fail("DOCK_BOOKED", "I3 is already booked at that time.");
    await tx.dockAppointment.updateMany({ where: { returnId: r.id, status: "BOOKED" }, data: { status: "CANCELLED" } });
    await tx.dockAppointment.create({ data: { dockCode: I3, startsAt: at, endsAt: end, returnId: r.id, note: `Customer return ${returnNo}` } });
    await tx.returnOrder.update({ where: { id: r.id }, data: { stage: "AWAITING_COLLECTION", expectedAt: at, carrierName: carrierName || r.carrierName } });
    await audit(tx, user, ctx.at, { action: "RETURN_COLLECTION", entityType: "Return", entityId: returnNo, fromState: r.stage, toState: "Awaiting collection", detail: carrierName });
  });
}

export async function markInTransit(ctx: Ctx, returnNo: string) {
  const user = await actor(ctx, "returns.manage", "returns.approve");
  return inTx(ctx, async (tx) => {
    const r = await byNo(tx, returnNo);
    if (!["APPROVED", "AWAITING_COLLECTION"].includes(r.stage)) fail("STATE", "Only an approved return can be collected.");
    await tx.returnOrder.update({ where: { id: r.id }, data: { stage: "IN_TRANSIT", collectedAt: ctx.at } });
    await audit(tx, user, ctx.at, { action: "RETURN_COLLECTED", entityType: "Return", entityId: returnNo, fromState: r.stage, toState: "In return transit" });
  });
}

/** Gate 2 check-in; the vehicle takes I3 when it is free, otherwise it waits. */
export async function gateInReturn(ctx: Ctx, returnNo: string, plate: string) {
  const user = await actor(ctx, "yard.manage");
  return inTx(ctx, async (tx) => {
    const r = await byNo(tx, returnNo);
    const open = await tx.vehicleVisit.findFirst({ where: { returnId: r.id, departedAt: null } });
    if (open && open.dockCode) fail("STATE", "The vehicle is already at the dock.");
    if (!open && !["APPROVED", "AWAITING_COLLECTION", "IN_TRANSIT"].includes(r.stage) && !(r.stage === "AWAITING_INSPECTION" && r.lines.some((l) => l.receivedQty < l.approvedQty))) {
      fail("STATE", "Only an approved return is admitted.");
    }
    if (!plate.trim()) fail("PLATE", "Enter the vehicle plate.");
    const busy = await tx.vehicleVisit.findFirst({ where: { dockCode: I3, departedAt: null, dockReleasedAt: null, id: { not: open?.id ?? 0 } } });
    const at = busy ? {} : { dockCode: I3, dockAssignedAt: ctx.at, dockedAt: ctx.at, status: "DOCKED" };
    const appointment = await tx.dockAppointment.findFirst({ where: { returnId: r.id, status: "BOOKED" } });
    if (open) await tx.vehicleVisit.update({ where: { id: open.id }, data: at });
    else {
      await tx.vehicleVisit.create({
        data: { plateNo: plate.trim().toUpperCase(), returnId: r.id, appointmentId: appointment?.id, gateCode: "GATE-2", gateInAt: ctx.at, checkedInAt: ctx.at, origin: ctx.origin, status: "WAITING", ...at },
      });
      await tx.returnOrder.update({ where: { id: r.id }, data: { stage: "AT_GATE", arrivedAt: r.arrivedAt ?? ctx.at } });
    }
    await audit(tx, user, ctx.at, { action: "RETURN_GATE_IN", entityType: "Return", entityId: returnNo, toState: busy ? "Waiting for I3" : "Docked at I3", detail: plate });
    return busy ? "Vehicle is waiting for I3." : "Vehicle docked at I3.";
  });
}

export async function gateOutReturn(ctx: Ctx, returnNo: string) {
  const user = await actor(ctx, "yard.manage", "inventory.return");
  return inTx(ctx, async (tx) => {
    const r = await byNo(tx, returnNo);
    const visit = (await tx.vehicleVisit.findFirst({ where: { returnId: r.id, departedAt: null } })) ?? fail("STATE", "No vehicle is on site for this return.");
    await tx.vehicleVisit.update({ where: { id: visit.id }, data: { status: "GATE_OUT", departedAt: ctx.at, dockReleasedAt: ctx.at } });
    await tx.dockAppointment.updateMany({ where: { returnId: r.id, status: "BOOKED" }, data: { status: "COMPLETED" } });
    await audit(tx, user, ctx.at, { action: "RETURN_GATE_OUT", entityType: "Return", entityId: returnNo });
  });
}

export interface ReceiptInput {
  returnNo: string;
  /** Product code or barcode on the goods. */
  scan: string;
  quantity: number;
  /** Set to false when the carton is torn or crushed. */
  packagingOk?: boolean;
  lotUnknown?: boolean;
  note?: string;
}

/**
 * Counts goods in at I3. What was approved goes to quarantine for inspection; anything beyond it,
 * or a product that was never expected, goes there too but stays under investigation.
 */
export async function receiveReturn(ctx: Ctx, input: ReceiptInput) {
  const user = await actor(ctx, "inventory.return");
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) fail("QUANTITY", "Enter the quantity counted.");
  return inTx(ctx, async (tx) => {
    const r = await byNo(tx, input.returnNo);
    if (!r.approvedAt || RETURN_DONE.includes(r.stage)) fail("STATE", `${r.rmaNo} is not approved for receipt.`);
    const visit = await tx.vehicleVisit.findFirst({ where: { returnId: r.id, departedAt: null, dockCode: I3 } });
    if (!visit) fail("NOT_AT_DOCK", "The vehicle must be at dock I3 before goods are received.");
    const scan = input.scan.trim().toUpperCase();
    const sku = await tx.sku.findFirst({ where: { OR: [{ code: scan }, { barcode: input.scan.trim() }] } });
    if (!sku) {
      await raise({ ...ctx, db: tx as Ctx["db"] }, { kind: "RETURN_UNIDENTIFIED", severity: "high", entity: r.rmaNo, href: `/returns/case/${r.rmaNo}`, detail: `Unreadable or unknown barcode “${scan}” in the returned goods. Keep them at I3 until identified.` });
      return { received: 0, held: 0, message: "Barcode not recognised. An investigation was opened; no stock was recorded." };
    }
    const lines = r.lines.filter((l) => l.skuId === sku.id);
    let left = input.quantity;
    let received = 0;
    let excess = 0;
    const quarantine = await locationByCode(tx, "QUAR-01");
    const virtual = await locationByCode(tx, VIRTUAL.CUSTOMER);

    const post = async (quantity: number, lotId: number | null, returnLineId: number | null, problem: string | null) => {
      const lot =
        lotId && !input.lotUnknown
          ? await tx.lot.findUniqueOrThrow({ where: { id: lotId } })
          : await tx.lot.upsert({ where: { skuId_lotNo: { skuId: sku.id, lotNo: `UNKNOWN-${r.rmaNo}` } }, create: { skuId: sku.id, lotNo: `UNKNOWN-${r.rmaNo}`, receivedAt: ctx.at }, update: {} });
      const lpn = await newLpn(tx, ctx, "RTU");
      const reason = problem ?? `Customer return ${r.rmaNo}: ${r.reason}`;
      await move(tx, ctx, {
        type: "CUSTOMER_RETURN", skuId: sku.id, lotId: lot.id, quantity, fromId: virtual.id, toId: quarantine.id,
        fromStatus: null, toStatus: "HOLD", toLpnId: lpn.id, refType: "RETURN", refId: r.rmaNo, reason,
      });
      await tx.qualityHold.create({
        data: {
          lpnCode: lpn.code, skuCode: sku.code, skuId: sku.id, lotId: lot.id, quantity, reason, openedAt: ctx.at, origin: "CUSTOMER_RETURN",
          defectSource: input.packagingOk === false ? "TRANSPORT" : "CUSTOMER_RETURN", returnLineId, status: problem ? "INVESTIGATING" : "OPEN",
          condition: input.packagingOk === false ? "DAMAGED" : "UNVERIFIED", investigation: input.note || null,
        },
      });
      return lpn.code;
    };

    const units: string[] = [];
    for (const line of lines) {
      const take = Math.min(left, line.approvedQty - line.receivedQty);
      if (take <= 0) continue;
      units.push(await post(take, line.lotId, line.id, null));
      await tx.returnLine.update({ where: { id: line.id }, data: { receivedQty: { increment: take } } });
      left -= take;
      received += take;
    }
    if (left > 0) {
      excess = left;
      const problem = lines.length ? `Excess quantity on ${r.rmaNo}` : `Unexpected product on ${r.rmaNo}`;
      units.push(await post(left, lines[0]?.lotId ?? null, null, problem));
      await raise({ ...ctx, db: tx as Ctx["db"] }, { kind: "RETURN_DISCREPANCY", severity: "high", entity: r.rmaNo, href: `/returns/case/${r.rmaNo}`, detail: `${problem}: ${excess} × ${sku.code}. Held for investigation.` });
    }
    await tx.returnOrder.update({ where: { id: r.id }, data: { stage: "AWAITING_INSPECTION", status: "IN_PROGRESS", receivedAt: r.receivedAt ?? ctx.at } });
    await audit(tx, user, ctx.at, { action: "RETURN_RECEIVE", entityType: "Return", entityId: r.rmaNo, toState: "Awaiting inspection", quantity: input.quantity, detail: `${sku.code} on ${units.join(", ")}` });
    return { received, held: excess, units, message: `${input.quantity} × ${sku.code} received into quarantine as ${units.join(", ")}${excess ? `; ${excess} under investigation` : ""}.` };
  });
}

/** The stage of a received return follows from what has happened to its held goods. */
export async function refreshReturn(tx: Tx, returnLineId: number | null, at: Date) {
  if (!returnLineId) return;
  const line = await tx.returnLine.findUniqueOrThrow({ where: { id: returnLineId } });
  const r = await tx.returnOrder.findUniqueOrThrow({ where: { id: line.returnId }, include: { lines: true } });
  const holds = await tx.qualityHold.findMany({ where: { returnLineId: { in: r.lines.map((l) => l.id) } } });
  const open = holds.filter((h) => !h.closedAt);
  const complete = r.lines.every((l) => l.receivedQty >= l.approvedQty);
  const stage =
    open.length === 0 ? (complete ? "CLOSED" : "PARTIALLY_RESOLVED")
    : open.some((h) => h.status === "INSPECTING") ? "INSPECTING"
    : open.some((h) => ["REPACK", "PENDING_ASSESSMENT", "CLAIM_INTERNAL", "DISPOSAL_REQUESTED", "DISPOSAL_APPROVED"].includes(h.status)) ? "AWAITING_RESOLUTION"
    : open.some((h) => h.status === "SUPPLIER_DEFECT") ? "DISPOSITION"
    : holds.some((h) => h.closedAt) ? "PARTIALLY_RESOLVED" : "AWAITING_INSPECTION";
  await tx.returnOrder.update({
    where: { id: r.id },
    data: { stage, ...(stage === "CLOSED" ? { status: "COMPLETED", closedAt: at, resolvedAt: at, resolution: r.resolution ?? "Goods dispositioned" } : {}) },
  });
}

/** Commercial outcome for the customer; it moves no stock. */
export async function recordResolution(ctx: Ctx, returnNo: string, resolution: string, note: string) {
  const user = await actor(ctx, "returns.approve");
  const r = await byNo(ctx.db, returnNo);
  if (r.resolutionNote) fail("DUPLICATE", "A resolution is already recorded.");
  needReason(note);
  await ctx.db.returnOrder.update({ where: { id: r.id }, data: { resolution, resolutionNote: note } });
  await audit(ctx.db, user, ctx.at, { action: "RETURN_RESOLUTION", entityType: "Return", entityId: returnNo, toState: resolution, reason: note });
}
