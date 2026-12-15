/**
 * One quality hold register for every source. A decision may split a hold; every split keeps the
 * product, lot, reason and history, so quantities always add up to what was held.
 */
import { DEFECT_SOURCES, DISPOSITIONS, HOLD_ORIGINS, INSPECTION_CHECKS, type Disposition } from "../../domain/control";
import { VIRTUAL } from "../../domain/movements";
import { createPutawayTask } from "../inbound/putaway";
import { actor, audit, clearExceptions, code, fail, inTx, locationByCode, move, needReason, newLpn, raise, stockOf, type Ctx, type Tx } from "./core";
import { refreshReturn } from "./returns";
import { addRtvItem } from "./rtv";

export const holdNo = (id: number) => code("QH", id);
const DECIDABLE = ["OPEN", "INVESTIGATING", "INSPECTING", "ESCALATED", "DEFECTIVE", "PENDING_ASSESSMENT", "CLAIM_INTERNAL"];

async function openHold(tx: Tx, holdId: number) {
  const hold = (await tx.qualityHold.findUnique({ where: { id: holdId } })) ?? fail("NOT_FOUND", "There is no such hold.");
  if (hold.closedAt) fail("STATE", `${holdNo(holdId)} is already closed.`);
  const sku = await tx.sku.findUniqueOrThrow({ where: { code: hold.skuCode } });
  const balance = (await stockOf(tx, hold.lpnCode!, sku.id, "HOLD")) ?? fail("NOT_FOUND", `No held stock of ${sku.code} on ${hold.lpnCode}.`);
  return { hold, sku, balance };
}

/** Puts available stock on hold, from any location. Used by counting, storage and investigations. */
export async function placeHold(ctx: Ctx, input: { locationCode: string; skuCode: string; quantity: number; reason: string; origin: string; defectSource?: string; lpnCode?: string }) {
  const user = await actor(ctx, "inventory.hold");
  const reason = needReason(input.reason);
  if (!(input.origin in HOLD_ORIGINS)) fail("ORIGIN", "Choose where the hold started.");
  return inTx(ctx, async (tx) => {
    const location = await locationByCode(tx, input.locationCode.trim().toUpperCase());
    const sku = (await tx.sku.findUnique({ where: { code: input.skuCode.trim().toUpperCase() } })) ?? fail("NOT_FOUND", `There is no product ${input.skuCode}.`);
    const balance = await tx.inventoryBalance.findFirst({
      where: { locationId: location.id, skuId: sku.id, status: "AVAILABLE", ...(input.lpnCode ? { lpn: { code: input.lpnCode } } : {}) },
      include: { lpn: true }, orderBy: { quantity: "desc" },
    });
    if (!balance || !Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > balance.quantity) {
      fail("QUANTITY", `${location.code} holds ${balance?.quantity ?? 0} available of ${sku.code}.`);
    }
    const quarantine = await locationByCode(tx, "QUAR-01");
    const lpn = await newLpn(tx, ctx, "QH");
    await move(tx, ctx, {
      type: "STATUS_CHANGE", skuId: sku.id, lotId: balance.lotId, quantity: input.quantity, fromId: location.id, toId: quarantine.id,
      fromStatus: "AVAILABLE", toStatus: "HOLD", lpnId: balance.lpnId, toLpnId: lpn.id, refType: "HOLD", refId: lpn.code, reason,
    });
    const hold = await tx.qualityHold.create({
      data: {
        lpnCode: lpn.code, skuCode: sku.code, skuId: sku.id, lotId: balance.lotId, quantity: input.quantity, reason, openedAt: ctx.at,
        origin: input.origin, defectSource: input.defectSource ?? "UNKNOWN", condition: "UNVERIFIED",
      },
    });
    await audit(tx, user, ctx.at, { action: "HOLD_PLACE", entityType: "Hold", entityId: holdNo(hold.id), toState: "On hold", quantity: input.quantity, reason });
    return hold.id;
  });
}

export async function beginInspection(ctx: Ctx, holdId: number) {
  const user = await actor(ctx, "quarantine.decide");
  return inTx(ctx, async (tx) => {
    const { hold, sku, balance } = await openHold(tx, holdId);
    if (!["OPEN", "INVESTIGATING", "ESCALATED", "PENDING_ASSESSMENT"].includes(hold.status)) fail("STATE", "This hold is not waiting for inspection.");
    // Repacked goods are still at the bench; the inspector brings them back to quarantine.
    const quarantine = await locationByCode(tx, "QUAR-01");
    const bench = await locationByCode(tx, "PACK-1");
    if (balance.locationId === bench.id) {
      await move(tx, ctx, {
        type: "TRANSFER", skuId: sku.id, lotId: balance.lotId, quantity: balance.quantity, fromId: bench.id, toId: quarantine.id,
        fromStatus: "HOLD", toStatus: "HOLD", lpnId: balance.lpnId, toLpnId: balance.lpnId, refType: "HOLD", refId: holdNo(holdId),
      });
    }
    await tx.qualityHold.update({ where: { id: holdId }, data: { status: "INSPECTING", inspectorId: user.id, responsibleId: user.id } });
    await refreshReturn(tx, hold.returnLineId, ctx.at);
    await audit(tx, user, ctx.at, { action: "HOLD_INSPECT", entityType: "Hold", entityId: holdNo(holdId), fromState: hold.status, toState: "Under inspection" });
  });
}

export interface Split {
  disposition: Disposition;
  quantity: number;
}

export interface DecisionInput {
  splits: Split[];
  checks: string[];
  note: string;
  defectSource?: string;
  evidence?: string;
}

/** Applies one inspection result, possibly divided between several dispositions. */
export async function decide(ctx: Ctx, holdId: number, input: DecisionInput) {
  const user = await actor(ctx, "quarantine.decide");
  const note = needReason(input.note);
  const splits = input.splits.filter((s) => s.quantity > 0);
  if (!splits.length) fail("QUANTITY", "Enter the quantity for at least one disposition.");
  if (splits.some((s) => !(s.disposition in DISPOSITIONS) || !Number.isInteger(s.quantity))) fail("QUANTITY", "Quantities are whole units.");
  if (input.defectSource && !(input.defectSource in DEFECT_SOURCES)) fail("SOURCE", "Choose where the defect arose.");

  const released = await inTx(ctx, async (tx) => {
    const { hold, sku, balance } = await openHold(tx, holdId);
    if (!DECIDABLE.includes(hold.status)) fail("STATE", "A decision on this hold is already being carried out.");
    const total = splits.reduce((n, s) => n + s.quantity, 0);
    if (total > hold.quantity) fail("QUANTITY", `${holdNo(holdId)} holds ${hold.quantity}; ${total} were allotted.`);
    if (splits.some((s) => s.disposition === "RESELLABLE")) {
      if (hold.status === "DEFECTIVE") fail("DEFECTIVE", "Goods confirmed defective cannot be released.");
      const missing = Object.entries(INSPECTION_CHECKS).filter(([k]) => !input.checks.includes(k));
      if (missing.length) fail("CHECKLIST", `Release needs every check. Missing: ${missing.map(([, v]) => v).join(", ")}.`);
    }
    if (splits.some((s) => s.disposition === "SUPPLIER_DEFECT") && (input.defectSource !== "SUPPLIER_INBOUND" || !input.evidence?.trim())) {
      fail("ATTRIBUTION", "Charging a supplier needs the source “Supplier-related inbound defect” and the evidence for it.");
    }
    const lpns: string[] = [];
    let remaining = hold.quantity;
    for (const split of splits) {
      let lpn = balance.lpn!;
      let target = hold;
      if (split.quantity < remaining) {
        lpn = await newLpn(tx, ctx, "QH");
        await move(tx, ctx, {
          type: "TRANSFER", skuId: sku.id, lotId: balance.lotId, quantity: split.quantity, fromId: balance.locationId, toId: balance.locationId,
          fromStatus: "HOLD", toStatus: "HOLD", lpnId: balance.lpnId, toLpnId: lpn.id, refType: "HOLD", refId: holdNo(holdId),
        });
        const { id, ...copy } = hold;
        void id;
        target = await tx.qualityHold.create({ data: { ...copy, lpnCode: lpn.code, quantity: split.quantity, parentId: hold.parentId ?? hold.id } });
        await tx.qualityHold.update({ where: { id: holdId }, data: { quantity: { decrement: split.quantity } } });
      }
      remaining -= split.quantity;
      const common = {
        investigation: note, checklist: input.checks.join(","), inspectorId: user.id, skuId: sku.id, lotId: balance.lotId,
        defectSource: input.defectSource ?? hold.defectSource, expectedDisposition: DISPOSITIONS[split.disposition],
      };
      const set = (data: object) => tx.qualityHold.update({ where: { id: target.id }, data: { ...common, ...data } });

      if (split.disposition === "RESELLABLE") {
        await move(tx, ctx, {
          type: "STATUS_CHANGE", skuId: sku.id, lotId: balance.lotId, quantity: split.quantity, fromId: balance.locationId, toId: balance.locationId,
          fromStatus: "HOLD", toStatus: "AWAITING_PUTAWAY", lpnId: lpn.id, toLpnId: lpn.id, refType: "HOLD", refId: holdNo(target.id), reason: note,
        });
        await set({ status: "RELEASED", closedAt: ctx.at, disposition: `Resellable: ${note}` });
        lpns.push(lpn.code);
      } else if (split.disposition === "REPACK") {
        const bench = await locationByCode(tx, "PACK-1");
        await move(tx, ctx, {
          type: "TRANSFER", skuId: sku.id, lotId: balance.lotId, quantity: split.quantity, fromId: balance.locationId, toId: bench.id,
          fromStatus: "HOLD", toStatus: "HOLD", lpnId: lpn.id, toLpnId: lpn.id, refType: "HOLD", refId: holdNo(target.id),
        });
        await set({ status: "REPACK" });
      } else if (split.disposition === "ASSESS") {
        await set({ status: "PENDING_ASSESSMENT", responsibleId: user.id });
      } else if (split.disposition === "SUPPLIER_DEFECT") {
        const supplierId = hold.supplierId ?? sku.supplierId ?? fail("SUPPLIER", `${sku.code} has no supplier on record.`);
        await set({ status: "SUPPLIER_DEFECT", condition: "DAMAGED", supplierId, disposition: `Supplier defect: ${input.evidence}` });
        await addRtvItem(tx, ctx, target.id);
      } else if (split.disposition === "INTERNAL_DAMAGE") {
        const source = input.defectSource ?? "UNKNOWN";
        if (source === "SUPPLIER_INBOUND") fail("ATTRIBUTION", "Internal or transport damage is not charged to the supplier.");
        await set({ status: "CLAIM_INTERNAL", condition: "DAMAGED" });
        await raise({ ...ctx, db: tx as Ctx["db"] }, { kind: "INTERNAL_DAMAGE", severity: "warning", entity: holdNo(target.id), href: `/returns/quarantine?hold=${target.id}`, detail: `${split.quantity} × ${sku.code}: ${DEFECT_SOURCES[source as keyof typeof DEFECT_SOURCES]}. Decide the claim and the goods.` });
      } else {
        await set({ status: "DISPOSAL_REQUESTED", condition: "DAMAGED", responsibleId: user.id, disposition: `Disposal requested: ${note}` });
      }
      await audit(tx, user, ctx.at, {
        action: "HOLD_DISPOSITION", entityType: "Hold", entityId: holdNo(target.id), fromState: hold.status, toState: DISPOSITIONS[split.disposition],
        quantity: split.quantity, reason: note, detail: lpn.code,
      });
    }
    await refreshReturn(tx, hold.returnLineId, ctx.at);
    if (remaining === 0) await clearExceptions(tx, ctx.at, "QC_FAIL", hold.lpnCode!, "Disposition decided");
    return lpns;
  });
  // Released goods become available only when put-away is confirmed.
  for (const lpn of released) await createPutawayTask(ctx, lpn);
  return released.length;
}

/** Repacked goods come back for a second inspection before anything can be released. */
export async function completeRepack(ctx: Ctx, holdId: number, materials: string) {
  const user = await actor(ctx, "inventory.pack", "quarantine.decide");
  needReason(materials);
  return inTx(ctx, async (tx) => {
    const { hold } = await openHold(tx, holdId);
    if (hold.status !== "REPACK") fail("STATE", "This hold is not being repacked.");
    await tx.qualityHold.update({ where: { id: holdId }, data: { status: "OPEN", investigation: `Repacked: ${materials}. Reinspect before release.` } });
    await refreshReturn(tx, hold.returnLineId, ctx.at);
    await audit(tx, user, ctx.at, { action: "HOLD_REPACKED", entityType: "Hold", entityId: holdNo(holdId), fromState: "Repacking required", toState: "Awaiting reinspection", reason: materials });
  });
}

export async function approveDisposal(ctx: Ctx, holdId: number) {
  const user = await actor(ctx, "inventory.adjust");
  return inTx(ctx, async (tx) => {
    const { hold } = await openHold(tx, holdId);
    if (hold.status !== "DISPOSAL_REQUESTED") fail("STATE", "No disposal is waiting for approval.");
    if (hold.responsibleId === user.id) fail("SELF_APPROVAL", "The person who asked for disposal cannot approve it.");
    await tx.qualityHold.update({ where: { id: holdId }, data: { status: "DISPOSAL_APPROVED" } });
    await audit(tx, user, ctx.at, { action: "DISPOSAL_APPROVE", entityType: "Hold", entityId: holdNo(holdId), fromState: "Disposal requested", toState: "Disposal approved", quantity: hold.quantity });
  });
}

/** Stock leaves the books only when the goods have physically been destroyed or carried away. */
export async function confirmDisposal(ctx: Ctx, holdId: number, evidence: string) {
  const user = await actor(ctx, "inventory.adjust");
  needReason(evidence);
  return inTx(ctx, async (tx) => {
    const { hold, sku, balance } = await openHold(tx, holdId);
    if (hold.status !== "DISPOSAL_APPROVED") fail("STATE", "Disposal is not approved.");
    const out = await locationByCode(tx, VIRTUAL.ADJUSTMENT);
    await move(tx, ctx, {
      type: "ADJUSTMENT", skuId: sku.id, lotId: balance.lotId, quantity: balance.quantity, fromId: balance.locationId, toId: out.id,
      fromStatus: "HOLD", toStatus: null, lpnId: balance.lpnId, refType: "DISPOSAL", refId: holdNo(holdId), reason: evidence, key: `dispose-${holdId}`,
    });
    await tx.qualityHold.update({ where: { id: holdId }, data: { status: "DISPOSED", closedAt: ctx.at, disposition: `Disposed: ${evidence}` } });
    await refreshReturn(tx, hold.returnLineId, ctx.at);
    await audit(tx, user, ctx.at, { action: "DISPOSAL_CONFIRM", entityType: "Hold", entityId: holdNo(holdId), fromState: "Disposal approved", toState: "Disposed", quantity: balance.quantity, reason: evidence });
  });
}

/** After 16:00: every hold confirmed defective and attributable to a supplier gets an RTV transfer. */
export async function endOfDayTransfers(ctx: Ctx) {
  const user = await actor(ctx, "rtv.manage", "quarantine.decide");
  return inTx(ctx, async (tx) => {
    const holds = await tx.qualityHold.findMany({ where: { closedAt: null, status: "DEFECTIVE" } });
    let made = 0;
    let skipped = 0;
    for (const hold of holds) {
      const sku = await tx.sku.findUniqueOrThrow({ where: { code: hold.skuCode } });
      if (!hold.supplierId && !sku.supplierId) skipped++;
      else if (await addRtvItem(tx, ctx, hold.id)) made++;
    }
    await audit(tx, user, ctx.at, { action: "RTV_END_OF_DAY", entityType: "Hold", entityId: "QUAR-01", detail: `${made} transfers, ${skipped} without a supplier` });
    return { made, skipped };
  });
}
