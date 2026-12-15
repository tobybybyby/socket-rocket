/**
 * Refilling pick locations from reserve. Reservations travel with the stock they reserve, so
 * a refill never loses or duplicates an order's claim.
 */
import { laneCartons } from "../../domain/catalog";
import { replenishCartons, replenPriority, WAVES } from "../../domain/outbound";
import { actor, atHour, audit, awaitingRefill, dayKey, fail, inTx, locationByCode, move, refreshOrder, type Ctx, type Tx } from "./core";

export interface ReplenDetail {
  lanes: { code: string; units: number }[];
  rationale: string;
  dropCode: string;
  homeCode: string;
}

export const OPEN_TASK = ["OPEN", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "AWAITING_CONFIRMATION"] as const;

export const detailOf = (task: { detail: string | null }) => JSON.parse(task.detail ?? "{}") as ReplenDetail;

export const laneLimits = (location: { minCartons: number | null; maxCartons: number | null }, skuCode: string) => ({
  min: location.minCartons ?? 1,
  max: location.maxCartons ?? laneCartons(skuCode),
});
export const faceLimits = (location: { minCartons: number | null; maxCartons: number | null }, sku: { unitsPerPallet: number; unitsPerCarton: number }) => {
  const max = location.maxCartons ?? Math.floor(sku.unitsPerPallet / sku.unitsPerCarton);
  return { min: location.minCartons ?? Math.max(1, Math.ceil(max * 0.15)), max };
};

/** Creates the tasks that are due now and returns how many. Never a second task for the same place. */
export async function evaluate(ctx: Ctx, options: { skuIds?: number[]; emergency?: boolean; reference?: string } = {}) {
  await actor(ctx, "inventory.replenish", "inventory.pick", "outbound.manage", "outbound.supervise");
  return inTx(ctx, (tx) => evaluateWithin(tx, ctx, options));
}

export async function evaluateWithin(tx: Tx, ctx: Ctx, options: { skuIds?: number[]; emergency?: boolean; reference?: string } = {}) {
  const skus = await tx.sku.findMany({
    where: { pickType: { in: ["PALLET_FACE", "CARTON_FLOW"] }, ...(options.skuIds ? { id: { in: options.skuIds } } : {}) },
  });
  const ids = skus.map((s) => s.id);
  const [homes, allocations, tasks, stock] = await Promise.all([
    tx.location.findMany({
      where: { assignedSkuId: { in: ids }, type: { in: ["CARTON_LANE", "PICK_FACE"] }, blocked: false },
      include: { balances: true },
      orderBy: { code: "asc" },
    }),
    tx.allocation.findMany({ where: { status: "OPEN", skuId: { in: ids } }, include: { location: true, line: { include: { outboundOrder: true } } } }),
    tx.task.findMany({ where: { type: "REPLENISHMENT", status: { in: [...OPEN_TASK] } } }),
    tx.inventoryBalance.findMany({
      where: { skuId: { in: ids }, status: "AVAILABLE", lpnId: { not: null }, location: { type: { in: ["RESERVE", "WING_STORAGE"] }, blocked: false } },
      include: { location: true, lot: true, lpn: true },
      orderBy: [{ lot: { receivedAt: "asc" } }, { id: "asc" }],
    }),
  ]);
  const busy = new Set(tasks.flatMap((t) => [t.toCode, ...(detailOf(t).lanes ?? []).map((l) => l.code)]));
  const usedPallets = new Set(tasks.map((t) => t.lpnCode));
  let made = 0;

  for (const sku of skus) {
    // Demand of released orders that is still waiting in reserve.
    const waiting = allocations.filter((a) => a.skuId === sku.id && a.line?.outboundOrder.releasedAt && awaitingRefill(a));
    const due = waiting.map((a) => a.line!.outboundOrder.dueAt.getTime()).sort((a, b) => a - b)[0];
    // A pallet promised whole to an order is not a refill source.
    const sources = stock.filter(
      (b) => b.skuId === sku.id && !usedPallets.has(b.lpn!.code) &&
        !allocations.some((a) => a.locationId === b.locationId && a.lpnId === b.lpnId && a.method === "PALLET"),
    );
    const source = sources.find((b) => waiting.some((a) => a.locationId === b.locationId && a.lpnId === b.lpnId)) ?? sources[0];
    if (!source) continue;
    const upc = sku.unitsPerCarton;
    const reservedAt = (locationId: number) => allocations.filter((a) => a.locationId === locationId).reduce((n, a) => n + a.quantity, 0);

    for (const type of ["PICK_FACE", "CARTON_LANE"] as const) {
      const places = homes.filter((h) => h.assignedSkuId === sku.id && h.type === type);
      if (!places.length) continue;
      const method = type === "PICK_FACE" ? "CARTON" : "UNIT";
      let demand = Math.ceil(waiting.filter((a) => a.method === method).reduce((n, a) => n + a.quantity, 0) / upc);
      let available = source.quantity;
      const fill: { code: string; units: number }[] = [];
      for (const place of places) {
        if (busy.has(place.code)) continue;
        const limits = type === "PICK_FACE" ? faceLimits(place, sku) : laneLimits(place, sku.code);
        const onHand = place.balances.reduce((n, b) => n + b.quantity, 0);
        const onHandCartons = Math.ceil(onHand / upc);
        let cartons = replenishCartons({
          onHandCartons, reservedCartons: Math.ceil(reservedAt(place.id) / upc), incomingCartons: 0,
          demandCartons: demand, minCartons: limits.min, maxCartons: limits.max,
        });
        if (options.emergency && cartons === 0) cartons = Math.max(0, limits.max - onHandCartons);
        if (type === "PICK_FACE") {
          // The face takes the whole replacement pallet.
          if (cartons > 0 && onHandCartons < limits.max * 0.5) fill.push({ code: place.code, units: source.quantity });
          break;
        }
        const units = Math.min(cartons * upc, available);
        if (units <= 0) continue;
        fill.push({ code: place.code, units });
        available -= units;
        demand = Math.max(0, demand - cartons);
      }
      if (!fill.length) continue;
      const onHandAll = places.reduce((n, p) => n + p.balances.reduce((m, b) => m + b.quantity, 0), 0);
      const interrupted = waiting.some((a) => a.method === method) && onHandAll === 0;
      const priority = replenPriority({
        interrupted, emergency: Boolean(options.emergency), velocity: sku.velocityClass,
        minutesToDeadline: due ? (due - ctx.at.getTime()) / 60_000 : null,
        hoursToEmpty: onHandAll === 0 ? 0 : null,
      });
      const emergency = options.emergency || interrupted;
      const detail: ReplenDetail = { lanes: fill, rationale: priority.rationale, dropCode: type === "PICK_FACE" ? "DROP-1" : "DROP-2", homeCode: source.location.code };
      await tx.task.create({
        data: {
          type: "REPLENISHMENT", status: "OPEN", subtype: emergency ? "EMERGENCY" : type === "PICK_FACE" ? "FACE" : "LANE",
          priority: priority.score, skuCode: sku.code, quantity: fill.reduce((n, f) => n + f.units, 0), fromCode: source.location.code,
          toCode: fill[0].code, lpnCode: source.lpn!.code, referenceType: "REPLEN", referenceId: options.reference ?? dayKey(ctx.at),
          detail: JSON.stringify(detail), createdAt: ctx.at,
        },
      });
      usedPallets.add(source.lpn!.code);
      fill.forEach((f) => busy.add(f.code));
      made++;
      break; // one pallet per product at a time; the next round follows when it is done
    }
  }
  return made;
}

/** Re-points open reservations on one pallet or location to another, splitting where only part moves. */
async function moveReservations(
  tx: Tx,
  from: { locationId: number; lpnId: number | null; skuId: number },
  to: { locationId: number; lpnId: number | null; lotId?: number },
  limit = Infinity,
  methods?: string[],
) {
  const open = await tx.allocation.findMany({
    where: { status: "OPEN", skuId: from.skuId, locationId: from.locationId, lpnId: from.lpnId, ...(methods ? { method: { in: methods } } : {}) },
    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
  });
  let room = limit;
  for (const a of open) {
    if (room <= 0) break;
    const part = Math.min(room, a.quantity);
    room -= part;
    const target = { locationId: to.locationId, lpnId: to.lpnId, lotId: to.lotId ?? a.lotId };
    if (part === a.quantity) await tx.allocation.update({ where: { id: a.id }, data: target });
    else {
      await tx.allocation.update({ where: { id: a.id }, data: { quantity: a.quantity - part } });
      const { id, ...rest } = a;
      void id;
      await tx.allocation.create({ data: { ...rest, ...target, quantity: part, pickedQty: 0, huCode: null } });
    }
  }
}

async function refreshWaiting(tx: Tx, skuId: number, at: Date) {
  const lines = await tx.allocation.findMany({ where: { skuId, status: "OPEN" }, include: { line: true } });
  for (const orderId of new Set(lines.flatMap((a) => (a.line ? [a.line.outboundOrderId] : [])))) await refreshOrder(tx, orderId, at);
}

/** Performs the next step of a replenishment task. Each physical step needs the pallet label. */
export async function advanceReplenishment(ctx: Ctx, taskId: number, input: { scan?: string; assigneeId?: number; equipmentCode?: string } = {}) {
  const user = await actor(ctx, "inventory.replenish");
  const message = await inTx(ctx, async (tx) => {
    const task = await tx.task.findUniqueOrThrow({ where: { id: taskId } });
    if (task.type !== "REPLENISHMENT" || task.status === "DONE" || task.status === "CANCELLED") fail("STATE", "This task is already closed.");
    const detail = detailOf(task);
    const sku = await tx.sku.findUniqueOrThrow({ where: { code: task.skuCode! } });
    const lpn = await tx.lpn.findUniqueOrThrow({ where: { code: task.lpnCode! } });
    const note = (from: string, to: string) =>
      audit(tx, user, ctx.at, { action: "REPLENISH", entityType: "Task", entityId: String(task.id), fromState: from, toState: to, detail: `${sku.code} ${lpn.code}` });
    const scanned = () => {
      if (input.scan?.trim().toUpperCase() !== lpn.code) fail("WRONG_SCAN", `Scan pallet ${lpn.code}; "${input.scan ?? ""}" is not the source pallet.`);
    };

    if (task.status === "OPEN" || task.status === "ASSIGNED") {
      await tx.task.update({
        where: { id: task.id },
        data: { status: "ACCEPTED", assigneeId: input.assigneeId || user.id, equipmentCode: input.equipmentCode || "RT-1", acceptedAt: ctx.at },
      });
      await note(task.status, "ACCEPTED");
      return "Task accepted.";
    }

    if (task.status === "ACCEPTED") {
      scanned();
      const source = await locationByCode(tx, task.fromCode!);
      const balance = await tx.inventoryBalance.findFirst({ where: { locationId: source.id, lpnId: lpn.id, skuId: sku.id, status: "AVAILABLE" } });
      if (!balance) fail("NOT_THERE", `${lpn.code} is no longer at ${source.code}. Cancel the task and create it again.`);
      const drop = await locationByCode(tx, detail.dropCode);
      await moveReservations(tx, { locationId: source.id, lpnId: lpn.id, skuId: sku.id }, { locationId: drop.id, lpnId: lpn.id });
      await move(tx, ctx, {
        type: "TRANSFER", skuId: sku.id, lotId: balance.lotId, quantity: balance.quantity, fromId: source.id, toId: drop.id,
        fromStatus: "AVAILABLE", toStatus: "AVAILABLE", lpnId: lpn.id, toLpnId: lpn.id, refType: "REPLEN", refId: String(task.id),
      });
      await tx.task.update({ where: { id: task.id }, data: { status: "IN_PROGRESS", startedAt: ctx.at, pickedUpAt: ctx.at } });
      await note("ACCEPTED", "IN_PROGRESS");
      return `Pallet at drop-off point ${drop.code}.`;
    }

    const drop = await locationByCode(tx, detail.dropCode);
    const balance = await tx.inventoryBalance.findFirst({ where: { locationId: drop.id, lpnId: lpn.id, skuId: sku.id } });

    if (task.status === "IN_PROGRESS") {
      scanned();
      if (!balance) fail("NOT_THERE", `${lpn.code} is not at ${drop.code}.`);
      let left = balance.quantity;
      for (const lane of detail.lanes) {
        const target = await tx.location.findUniqueOrThrow({ where: { code: lane.code }, include: { balances: true } });
        if (target.type === "PICK_FACE") {
          const old = target.balances[0];
          if (old) {
            // Claims on the old pallet move to the new one; the remainder goes into the space just freed.
            const home = await locationByCode(tx, detail.homeCode);
            await moveReservations(tx, { locationId: target.id, lpnId: old.lpnId, skuId: sku.id }, { locationId: drop.id, lpnId: lpn.id, lotId: balance.lotId }, balance.quantity);
            await move(tx, ctx, {
              type: "TRANSFER", skuId: sku.id, lotId: old.lotId, quantity: old.quantity, fromId: target.id, toId: home.id,
              fromStatus: old.status, toStatus: "AVAILABLE", lpnId: old.lpnId, toLpnId: old.lpnId, refType: "REPLEN", refId: String(task.id),
            });
          }
          await moveReservations(tx, { locationId: drop.id, lpnId: lpn.id, skuId: sku.id }, { locationId: target.id, lpnId: lpn.id });
          await move(tx, ctx, {
            type: "REPLENISHMENT", skuId: sku.id, lotId: balance.lotId, quantity: left, fromId: drop.id, toId: target.id,
            fromStatus: "AVAILABLE", toStatus: "AVAILABLE", lpnId: lpn.id, toLpnId: lpn.id, refType: "REPLEN", refId: String(task.id),
          });
          left = 0;
          break;
        }
        const max = laneLimits(target, sku.code).max * sku.unitsPerCarton;
        const units = Math.min(lane.units, left, max - target.balances.reduce((n, b) => n + b.quantity, 0));
        if (units <= 0) continue;
        await moveReservations(tx, { locationId: drop.id, lpnId: lpn.id, skuId: sku.id }, { locationId: target.id, lpnId: null }, units, ["UNIT", "CARTON"]);
        // Reservations that could not move must still fit on what remains on the pallet.
        await move(tx, ctx, {
          type: "REPLENISHMENT", skuId: sku.id, lotId: balance.lotId, quantity: units, fromId: drop.id, toId: target.id,
          fromStatus: "AVAILABLE", toStatus: "AVAILABLE", lpnId: lpn.id, refType: "REPLEN", refId: String(task.id),
        });
        left -= units;
      }
      const done = left === 0;
      await tx.task.update({ where: { id: task.id }, data: { status: done ? "DONE" : "AWAITING_CONFIRMATION", completedAt: done ? ctx.at : null } });
      await note("IN_PROGRESS", done ? "DONE" : "AWAITING_CONFIRMATION");
      await refreshWaiting(tx, sku.id, ctx.at);
      return done ? "Refill confirmed." : `Lanes filled. Return ${left} on ${lpn.code} to ${detail.homeCode}.`;
    }

    if (task.status === "AWAITING_CONFIRMATION") {
      scanned();
      const home = await locationByCode(tx, detail.homeCode);
      if (balance) {
        await moveReservations(tx, { locationId: drop.id, lpnId: lpn.id, skuId: sku.id }, { locationId: home.id, lpnId: lpn.id });
        await move(tx, ctx, {
          type: "TRANSFER", skuId: sku.id, lotId: balance.lotId, quantity: balance.quantity, fromId: drop.id, toId: home.id,
          fromStatus: "AVAILABLE", toStatus: "AVAILABLE", lpnId: lpn.id, toLpnId: lpn.id, refType: "REPLEN", refId: String(task.id),
        });
      }
      await tx.task.update({ where: { id: task.id }, data: { status: "DONE", completedAt: ctx.at } });
      await note("AWAITING_CONFIRMATION", "DONE");
      await refreshWaiting(tx, sku.id, ctx.at);
      return `Pallet back at ${home.code}: ${balance?.quantity ?? 0} ${sku.baseUom}.`;
    }
    fail("STATE", "This task cannot be advanced.");
  });
  // Demand larger than the space follows in the next round.
  const task = await ctx.db.task.findUniqueOrThrow({ where: { id: taskId } });
  if (task.status === "DONE") {
    const sku = await ctx.db.sku.findUniqueOrThrow({ where: { code: task.skuCode! } });
    await inTx(ctx, (tx) => evaluateWithin(tx, ctx, { skuIds: [sku.id] }));
  }
  return message;
}

export async function cancelReplenishment(ctx: Ctx, taskId: number, reason: string) {
  const user = await actor(ctx, "outbound.supervise");
  const task = await ctx.db.task.findUniqueOrThrow({ where: { id: taskId } });
  if (!["OPEN", "ASSIGNED", "ACCEPTED"].includes(task.status)) fail("STATE", "The pallet has already moved. Finish the task.");
  await ctx.db.task.update({ where: { id: taskId }, data: { status: "CANCELLED", exceptionNote: reason, completedAt: ctx.at } });
  await audit(ctx.db, user, ctx.at, { action: "REPLENISH_CANCEL", entityType: "Task", entityId: String(taskId), reason });
}

/** The next departure the current day still has, for urgency. */
export function nextDeparture(at: Date) {
  const day = dayKey(at);
  return WAVES.map((w) => atHour(day, w.departBy)).find((d) => d > at) ?? null;
}
