/**
 * Value-added service: components are reserved, picked to a bench, checked against the bill of
 * materials and transformed into the finished kit in one transaction, so stock never exists twice.
 */
import { VIRTUAL } from "../../domain/movements";
import { PACK_TOLERANCE_PCT } from "../../domain/outbound";
import { actor, audit, fail, inTx, locationByCode, move, raise, refreshOrder, settle, type Ctx, type Tx } from "./core";
import { openStock, plan, reallocateLine } from "./orders";

async function load(tx: Tx, code: string) {
  return (
    (await tx.kitWorkOrder.findUnique({ where: { code }, include: { allocations: { include: { sku: true, location: true } } } })) ??
    fail("NOT_FOUND", `There is no work order ${code}.`)
  );
}

export const bom = (tx: Tx | Ctx["db"], kitSkuId: number) => tx.kitComponent.findMany({ where: { kitSkuId }, include: { component: true }, orderBy: { id: "asc" } });

export async function createWorkOrder(ctx: Ctx, input: { kitSkuId: number; quantity: number; orderNo?: string; plannedAt?: Date }) {
  const user = await actor(ctx, "outbound.supervise", "inventory.pack");
  return inTx(ctx, async (tx) => {
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) fail("QUANTITY", "Enter the number of kits.");
    const kit = await tx.sku.findUnique({ where: { id: input.kitSkuId }, include: { kitSpec: true } });
    if (!kit?.kitSpec) fail("NOT_FOUND", "Choose a kit from the catalogue.");
    const code = `KWO-${String((await tx.kitWorkOrder.count()) + 1).padStart(4, "0")}`;
    await tx.kitWorkOrder.create({
      data: { code, kitSkuId: kit.id, quantity: input.quantity, orderNo: input.orderNo, createdAt: ctx.at, plannedAt: input.plannedAt ?? ctx.at },
    });
    await audit(tx, user, ctx.at, { action: "KIT_CREATE", entityType: "Work order", entityId: code, quantity: input.quantity, detail: kit.code });
    return code;
  });
}

/** Reserves every component, or nothing: a kit that cannot be completed is not started. */
export async function releaseWorkOrder(ctx: Ctx, code: string, station = "KIT-1") {
  const user = await actor(ctx, "inventory.pack");
  return inTx(ctx, async (tx) => {
    const wo = await load(tx, code);
    if (wo.status !== "OPEN") fail("STATE", "The work order is already released.");
    const parts = await bom(tx, wo.kitSkuId);
    if (!parts.length) fail("BOM", "The kit has no components.");
    const stock = await openStock(tx, parts.map((p) => p.componentId));
    const missing: string[] = [];
    for (const part of parts) {
      const { takes, short } = plan(part.component, stock.get(part.componentId) ?? [], part.quantity * wo.quantity, true);
      if (short) missing.push(`${part.component.code} (${short})`);
      for (const t of takes) {
        await tx.allocation.create({
          data: { workOrderId: wo.id, skuId: part.componentId, lotId: t.stock.lotId, locationId: t.stock.locationId, lpnId: t.stock.lpnId, quantity: t.quantity, method: "COMPONENT", createdAt: ctx.at },
        });
      }
    }
    if (missing.length) fail("COMPONENTS", `Missing components: ${missing.join(", ")}.`);
    await tx.kitWorkOrder.update({ where: { id: wo.id }, data: { status: "RELEASED", station, assigneeId: user.id, startedAt: ctx.at } });
    await audit(tx, user, ctx.at, { action: "KIT_RELEASE", entityType: "Work order", entityId: code, toState: "Released" });
  });
}

/** Brings the reserved components to the bench. */
export async function pickComponents(ctx: Ctx, code: string) {
  const user = await actor(ctx, "inventory.pick", "inventory.pack");
  // Picking moves stock with the pick permission; kit staff do not all hold it.
  const picker = (await ctx.db.user.findFirst({ where: { role: "PICKER", active: true, onBreak: false } })) ?? user;
  return inTx(ctx, async (tx) => {
    const wo = await load(tx, code);
    if (wo.status !== "RELEASED") fail("STATE", "Release the work order first.");
    const station = await locationByCode(tx, wo.station!);
    const n = await tx.lpn.count({ where: { code: { startsWith: "TOTE-" } } });
    const tote = await tx.lpn.create({ data: { code: `TOTE-${String(n + 1).padStart(6, "0")}`, type: "CARTON", createdAt: ctx.at } });
    for (const a of wo.allocations.filter((x) => x.status === "OPEN")) {
      await tx.allocation.update({ where: { id: a.id }, data: { quantity: 0, pickedQty: a.quantity, status: "PICKED", completedAt: ctx.at, huCode: tote.code, assigneeId: picker.id } });
      await move(tx, { ...ctx, userId: picker.id }, {
        type: "PICK", skuId: a.skuId, lotId: a.lotId, quantity: a.quantity, fromId: a.locationId, toId: station.id,
        fromStatus: "AVAILABLE", toStatus: "PICKED", lpnId: a.lpnId, toLpnId: tote.id, refType: "KITWO", refId: code,
      });
    }
    await tx.kitWorkOrder.update({ where: { id: wo.id }, data: { status: "PICKED" } });
    await audit(tx, user, ctx.at, { action: "KIT_PICK", entityType: "Work order", entityId: code });
  });
}

export async function scanComponent(ctx: Ctx, code: string, scan: string) {
  const user = await actor(ctx, "inventory.pack");
  return inTx(ctx, async (tx) => {
    const wo = await load(tx, code);
    if (wo.status !== "PICKED") fail("STATE", "Components are scanned after they reach the bench.");
    const value = scan.trim().toUpperCase();
    const part = (await bom(tx, wo.kitSkuId)).find((p) => p.component.code === value || p.component.barcode === value);
    if (!part) fail("WRONG_SKU", `${value || "Nothing"} is not a component of this kit.`);
    const scanned = new Set(wo.scanned.split(",").filter(Boolean));
    scanned.add(part.component.code);
    const all = (await bom(tx, wo.kitSkuId)).every((p) => scanned.has(p.component.code));
    await tx.kitWorkOrder.update({ where: { id: wo.id }, data: { scanned: [...scanned].join(","), status: all ? "VERIFIED" : "PICKED" } });
    await audit(tx, user, ctx.at, { action: "KIT_SCAN", entityType: "Work order", entityId: code, detail: part.component.code });
    return all;
  });
}

/** Consumes the components and creates the kit in the kit buffer, in one transaction. */
export async function assemble(ctx: Ctx, code: string, weightKg: number) {
  const user = await actor(ctx, "inventory.pack");
  return inTx(ctx, async (tx) => {
    const wo = await load(tx, code);
    if (wo.status === "DONE") fail("DUPLICATE", "This work order is already assembled.");
    if (wo.status !== "VERIFIED") fail("STATE", "Scan every component before confirming assembly.");
    const kit = await tx.sku.findUniqueOrThrow({ where: { id: wo.kitSkuId }, include: { kitSpec: true } });
    const expected = kit.kitSpec!.expectedWeightKg * wo.quantity;
    const deviation = (Math.abs(weightKg - expected) / expected) * 100;
    if (!(weightKg > 0) || deviation > PACK_TOLERANCE_PCT) {
      await raise(ctx, { kind: "KIT_WEIGHT", severity: "high", entity: code, href: "/packing/kitting", detail: `${weightKg || 0} kg measured, ${expected.toFixed(2)} kg expected. Check the contents.` });
      return { ok: false, expected };
    }
    const adjust = await locationByCode(tx, VIRTUAL.KIT);
    const lines = await tx.inventoryTransaction.findMany({ where: { type: "PICK", referenceType: "KITWO", referenceId: code } });
    for (const t of lines) {
      await move(tx, ctx, {
        type: "KIT_CONSUME", skuId: t.skuId, lotId: t.lotId, quantity: t.quantity, fromId: t.toLocationId, toId: adjust.id,
        fromStatus: "PICKED", toStatus: null, lpnId: t.toLpnId, refType: "KITWO", refId: code, key: `kit-consume-${t.id}`,
      });
    }
    const lot = await tx.lot.create({ data: { skuId: kit.id, lotNo: code, receivedAt: ctx.at } });
    const buffers = await tx.location.findMany({ where: { type: "KIT_BUFFER" }, include: { balances: true }, orderBy: { code: "asc" } });
    const buffer = buffers.sort((a, b) => a.balances.length - b.balances.length)[0];
    await move(tx, ctx, {
      type: "KIT_PRODUCE", skuId: kit.id, lotId: lot.id, quantity: wo.quantity, fromId: adjust.id, toId: buffer.id,
      fromStatus: null, toStatus: "AVAILABLE", refType: "KITWO", refId: code, key: `kit-produce-${code}`,
    });
    await tx.kitWorkOrder.update({ where: { id: wo.id }, data: { status: "DONE", completedAt: ctx.at, weightKg, lotNo: code } });
    await settle(tx, ctx.at, "KIT_WEIGHT", code, "Weight verified");
    await audit(tx, user, ctx.at, { action: "KIT_ASSEMBLE", entityType: "Work order", entityId: code, quantity: wo.quantity, detail: kit.code });
    if (wo.orderNo) {
      const order = await tx.outboundOrder.findUnique({ where: { orderNo: wo.orderNo }, include: { lines: true } });
      const line = order?.lines.find((l) => l.skuId === kit.id);
      if (order && line && order.stage !== "CANCELLED") {
        await reallocateLine(tx, ctx, line.id);
        await refreshOrder(tx, order.id, ctx.at);
      }
    }
    return { ok: true, expected };
  });
}

/** Takes finished, unpromised kits apart. Components not recovered are recorded as the loss. */
export async function disassemble(ctx: Ctx, code: string, input: { quantity: number; lost: { skuId: number; quantity: number }[]; reason: string }) {
  const user = await actor(ctx, "outbound.supervise");
  if (input.reason.trim().length < 5) fail("REASON_REQUIRED", "Say why the kit is taken apart.");
  return inTx(ctx, async (tx) => {
    const wo = await load(tx, code);
    if (wo.status !== "DONE") fail("STATE", "Only an assembled work order can be taken apart.");
    const lot = await tx.lot.findFirstOrThrow({ where: { skuId: wo.kitSkuId, lotNo: code } });
    const balance = await tx.inventoryBalance.findFirst({ where: { lotId: lot.id, status: "AVAILABLE" } });
    if (!balance || !Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > balance.quantity) {
      fail("QUANTITY", `${balance?.quantity ?? 0} kits of this work order are in the buffer.`);
    }
    const adjust = await locationByCode(tx, VIRTUAL.KIT);
    const bench = await locationByCode(tx, "KIT-1");
    await move(tx, ctx, {
      type: "KIT_CONSUME", skuId: wo.kitSkuId, lotId: lot.id, quantity: input.quantity, fromId: balance.locationId, toId: adjust.id,
      fromStatus: "AVAILABLE", toStatus: null, refType: "KITWO", refId: code,
    });
    const picks = await tx.inventoryTransaction.findMany({ where: { type: "PICK", referenceType: "KITWO", referenceId: code } });
    const loss: string[] = [];
    for (const part of await bom(tx, wo.kitSkuId)) {
      const total = part.quantity * input.quantity;
      const lost = Math.min(total, Math.max(0, input.lost.find((l) => l.skuId === part.componentId)?.quantity ?? 0));
      if (lost) loss.push(`${part.component.code} ${lost}`);
      const source = picks.find((p) => p.skuId === part.componentId)!;
      if (total - lost > 0) {
        await move(tx, ctx, {
          type: "KIT_PRODUCE", skuId: part.componentId, lotId: source.lotId, quantity: total - lost, fromId: adjust.id, toId: bench.id,
          fromStatus: null, toStatus: "AVAILABLE", refType: "KITWO", refId: code,
        });
      }
    }
    if (balance.quantity === input.quantity) await tx.kitWorkOrder.update({ where: { id: wo.id }, data: { status: "DISASSEMBLED" } });
    await audit(tx, user, ctx.at, { action: "KIT_DISASSEMBLE", entityType: "Work order", entityId: code, quantity: input.quantity, reason: input.reason, detail: loss.length ? `Lost: ${loss.join(", ")}` : "All components recovered" });
  });
}
