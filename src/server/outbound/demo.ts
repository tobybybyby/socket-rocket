/**
 * Synthetic store orders, and a robot operator that works them through the normal services.
 * The demonstration day, the guided scenarios and the tests use it; it has no shortcuts.
 */
import { CARTON, PROFILE } from "../../domain/outbound";
import { actor, atHour, dayKey, fail, inTx, refreshOrder, type Ctx } from "./core";
import { confirmPick } from "./picking";
import { completePacking, finalQc, awaitingQc, setItemCount, weigh } from "./packing";
import { advanceReplenishment, detailOf } from "./replenishment";
import { assemble, bom, pickComponents, releaseWorkOrder, scanComponent } from "./kitting";
import * as dispatch from "./dispatch";

/** Small seeded generator: the same seed always gives the same orders. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Generate {
  day: string;
  orders: number;
  /** Average lines per order. */
  lines?: number;
  /** Exact number of order lines to share over the orders. */
  totalLines?: number;
  seed?: number;
}

/**
 * Creates confirmed orders at the planning mix: about 15% full-carton lines, 60% loose units
 * and 25% coils. Order sizes vary around the average. A few orders carry a kit or a pallet.
 */
export async function generateOrders(ctx: Ctx, input: Generate) {
  await actor(ctx, "outbound.manage");
  const rnd = seeded(input.seed ?? Number(input.day.replaceAll("-", "")));
  const pick = <T>(list: T[]) => list[Math.floor(rnd() * list.length)];
  const [customers, skus, existing] = await Promise.all([
    ctx.db.customer.findMany({ where: { active: true, code: { startsWith: "ST-" } }, orderBy: { code: "asc" } }),
    ctx.db.sku.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    ctx.db.outboundOrder.count({ where: { orderNo: { startsWith: `SO-${input.day.replaceAll("-", "")}` } } }),
  ]);
  if (!customers.length) fail("NO_CUSTOMERS", "There are no demonstration customers.");
  const faces = skus.filter((s) => s.pickType === "PALLET_FACE");
  const flow = skus.filter((s) => s.pickType === "CARTON_FLOW");
  const fast = flow.filter((s) => s.velocityClass === "A");
  const wire = skus.filter((s) => s.pickType === "WIRE_CAGE");
  const kits = skus.filter((s) => s.pickType === "KIT");
  const average = input.lines ?? PROFILE.linesPerOrder;
  const picked = [...customers].sort(() => rnd() - 0.5);
  const cut = atHour(input.day, -9); // 15:00 the day before

  return inTx(ctx, async (tx) => {
    let lines = 0;
    for (let i = 0; i < input.orders; i++) {
      const customer = picked[i % picked.length];
      const size = Math.max(3, Math.round(average * (0.5 + rnd())));
      const chosen = new Map<number, number>();
      // With an exact total, keep drawing until this order has its share of different products.
      const share = input.totalLines ? Math.floor(input.totalLines / input.orders) + (i < input.totalLines % input.orders ? 1 : 0) : null;
      for (let n = 0; share === null ? n < size : chosen.size < share; n++) {
        const r = rnd();
        if (r < PROFILE.mix.CARTON) {
          const sku = pick(faces);
          chosen.set(sku.id, sku.unitsPerCarton * (rnd() < 0.85 ? 1 : 2));
        } else if (r < PROFILE.mix.CARTON + PROFILE.mix.UNIT) {
          const sku = rnd() < 0.5 && fast.length ? pick(fast) : pick(flow);
          const ceiling = Math.max(1, Math.min(10, Math.floor(sku.unitsPerCarton / 2), Math.floor(CARTON.maxKg / 4 / sku.unitWeightKg)));
          chosen.set(sku.id, 1 + Math.floor(rnd() * ceiling));
        } else {
          chosen.set(pick(wire).id, 1 + Math.floor(rnd() * 5));
        }
      }
      if (share === null && kits.length && rnd() < 0.08) chosen.set(pick(kits).id, 1 + Math.floor(rnd() * 2));
      if (share === null && rnd() < 0.015) {
        const sku = pick(fast);
        chosen.set(sku.id, sku.unitsPerPallet);
      }
      const orderNo = `SO-${input.day.replaceAll("-", "")}-${String(existing + i + 1).padStart(4, "0")}`;
      const at = new Date(cut.getTime() - Math.floor(rnd() * 8 * 3_600_000));
      await tx.outboundOrder.create({
        data: {
          orderNo, customerId: customer.id, status: "DRAFT", stage: "CONFIRMED", orderedAt: at, confirmedAt: at, dueAt: atHour(input.day, 16),
          priority: customer.priority, routeCode: customer.route, timeWindow: customer.timeWindow, origin: ctx.origin,
          lines: { create: [...chosen].map(([skuId, orderedQty]) => ({ skuId, orderedQty })) },
        },
      });
      lines += chosen.size;
    }
    return { orders: input.orders, lines };
  });
}

/** Operators by role, so that the robot respects permissions like anybody else. */
export async function crew(ctx: Ctx) {
  const users = await ctx.db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } });
  const of = (role: string) => users.filter((u) => u.role === role).map((u) => u.id);
  return {
    supervisor: of("SHIFT_SUPERVISOR")[0],
    pickers: of("PICKER"),
    forklifts: of("FORKLIFT_OPERATOR"),
    packers: of("PACKING_VAS_OPERATOR"),
    dispatch: of("DISPATCH_OFFICER")[0],
    gate: of("GATE_OFFICER")[0],
  };
}

/** Each step of the robot takes a little simulated time. */
export function ticking(ctx: Ctx) {
  let at = ctx.at.getTime();
  return (userId: number, seconds = 30): Ctx => ({ ...ctx, userId, at: new Date((at += seconds * 1000)) });
}

/** Runs refill tasks to the end, including the follow-up rounds they create. */
export async function runReplenishment(ctx: Ctx, limit = 400) {
  const people = await crew(ctx);
  const step = ticking(ctx);
  let done = 0;
  while (done < limit) {
    const task = await ctx.db.task.findFirst({
      where: { type: "REPLENISHMENT", status: { in: ["OPEN", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "AWAITING_CONFIRMATION"] } },
      orderBy: [{ priority: "desc" }, { id: "asc" }],
    });
    if (!task) break;
    const who = people.forklifts[done % people.forklifts.length];
    let status = task.status;
    while (status !== "DONE") {
      await advanceReplenishment(step(who, 100), task.id, { scan: task.lpnCode!, equipmentCode: `RT-${(done % 3) + 1}` });
      status = (await ctx.db.task.findUniqueOrThrow({ where: { id: task.id } })).status;
    }
    done++;
  }
  return done;
}

export const replenishmentLanes = (task: { detail: string | null }) => detailOf(task).lanes;

/** Confirms open picks of released orders that stand at their pick location, oldest order first. */
export async function runPicking(ctx: Ctx, options: { orderNos?: string[]; limit?: number; share?: number; methods?: string[] } = {}) {
  const open = await ctx.db.allocation.findMany({
    where: {
      status: "OPEN", paused: false, lineId: { not: null }, ...(options.methods ? { method: { in: options.methods } } : {}),
      line: { outboundOrder: { releasedAt: { not: null }, holdReason: null, ...(options.orderNos ? { orderNo: { in: options.orderNos } } : {}) } },
    },
    include: { sku: true, location: true, lpn: true, line: { include: { outboundOrder: true } } },
    orderBy: [{ line: { outboundOrder: { orderNo: "asc" } } }, { method: "asc" }, { id: "asc" }],
  });
  const ready = open.filter((a) => !((a.method === "UNIT" || a.method === "CARTON") && a.location.type !== "CARTON_LANE" && a.location.type !== "PICK_FACE"));
  const count = Math.min(options.limit ?? ready.length, Math.ceil(ready.length * (options.share ?? 1)));
  const people = await crew(ctx);
  const step = ticking(ctx);
  let done = 0;
  for (const a of ready.slice(0, count)) {
    const who = a.assigneeId ?? people.pickers[done % people.pickers.length];
    const user = await ctx.db.user.findUniqueOrThrow({ where: { id: who } });
    // Full pallets are assigned to forklift operators, who do not hold the pick permission.
    const operator = user.role === "PICKER" ? who : people.pickers[done % people.pickers.length];
    await confirmPick(step(operator, 20), a.id, {
      scanLocation: a.location.code,
      scanSku: a.method === "PALLET" ? a.lpn!.code : a.sku.code,
      quantity: a.quantity,
    });
    done++;
  }
  return done;
}

/** Refills and picks in turn until nothing more can move. */
export async function pickAndRefill(ctx: Ctx, orderNos?: string[], methods?: string[]) {
  let total = 0;
  for (let round = 0; round < 40; round++) {
    const at = new Date(ctx.at.getTime() + round * 600_000);
    const refills = await runReplenishment({ ...ctx, at });
    const picks = await runPicking({ ...ctx, at: new Date(at.getTime() + 60_000) }, { orderNos, methods });
    total += picks;
    if (!picks && !refills) break;
  }
  return total;
}

export async function runKitting(ctx: Ctx) {
  const people = await crew(ctx);
  const step = ticking(ctx);
  let done = 0;
  for (const wo of await ctx.db.kitWorkOrder.findMany({ where: { status: "OPEN" }, orderBy: { id: "asc" } })) {
    const who = people.packers[done % people.packers.length];
    await releaseWorkOrder(step(who), wo.code, `KIT-${(done % 3) + 1}`);
    await pickComponents(step(who, 120), wo.code);
    for (const part of await bom(ctx.db, wo.kitSkuId)) await scanComponent(step(who, 20), wo.code, part.component.code);
    const spec = await ctx.db.kitSpec.findUniqueOrThrow({ where: { skuId: wo.kitSkuId } });
    await assemble(step(who, spec.assemblyMinutes * 60 * wo.quantity), wo.code, spec.expectedWeightKg * wo.quantity);
    done++;
  }
  return done;
}

export async function expectedKg(ctx: Ctx, unitId: number) {
  const unit = await ctx.db.handlingUnit.findUniqueOrThrow({ where: { id: unitId }, include: { items: true } });
  const skus = new Map((await ctx.db.sku.findMany({ where: { id: { in: unit.items.map((i) => i.skuId) } } })).map((s) => [s.id, s]));
  return unit.items.reduce((n, i) => n + i.quantity * skus.get(i.skuId)!.unitWeightKg, unit.tareKg);
}

/** Packs picked cartons and passes the final check on everything that is ready. */
export async function runPacking(ctx: Ctx, options: { orderNos?: string[]; limit?: number; qcLimit?: number } = {}) {
  const people = await crew(ctx);
  const step = ticking(ctx);
  const where = options.orderNos ? { order: { orderNo: { in: options.orderNos } } } : {};
  const cartons = await ctx.db.handlingUnit.findMany({ where: { ...where, kind: "CARTON", status: "PICKED" }, include: { items: true }, orderBy: { id: "asc" }, take: options.limit });
  let n = 0;
  for (const unit of cartons) {
    const who = people.packers[n++ % people.packers.length];
    for (const item of unit.items.filter((i) => i.confirmedQty !== null && i.confirmedQty < i.quantity)) await setItemCount(step(who), unit.code, item.id, item.quantity);
    const result = await weigh(step(who, 60), unit.code, { measuredKg: Math.round((await expectedKg(ctx, unit.id)) * 1.004 * 1000) / 1000, manualReason: "Demo: checked by hand" });
    if (result.result === "PASS") await completePacking(step(who, 80), unit.code, { sealNo: `S-${unit.code.slice(-6)}`, station: `PACK-${(n % 2) + 1}` });
  }
  const ready = (await ctx.db.handlingUnit.findMany({ where: { ...where, status: { in: ["PACKED", "PICKED"] } }, orderBy: { id: "asc" } })).filter(awaitingQc);
  let q = 0;
  for (const unit of ready.slice(0, options.qcLimit ?? ready.length)) await finalQc(step(people.packers[q++ % people.packers.length]), unit.code, "PASSED");
  return { packed: cartons.length, checked: q };
}

/** Stages every checked unit of a shipment on its lane. */
export async function runStaging(ctx: Ctx, shipmentNo?: string) {
  const people = await crew(ctx);
  const step = ticking(ctx);
  const units = await ctx.db.handlingUnit.findMany({
    where: { status: "CHECKED", order: { shipment: shipmentNo ? { shipmentNo } : { isNot: null } } },
    include: { order: { include: { customer: true, shipment: true } } },
  });
  units.sort((a, b) => (a.order!.customer.dropSequence ?? 0) - (b.order!.customer.dropSequence ?? 0) || a.id - b.id);
  let done = 0;
  for (const unit of units) {
    const position = await dispatch.suggestPosition(ctx.db, unit.code);
    if (!position) continue;
    await dispatch.stageUnit(step(people.dispatch, 40), unit.code, position);
    done++;
  }
  return done;
}

export async function runLoading(ctx: Ctx, shipmentNo: string, dockCode: string, stopAt: "LOADING" | "DOCUMENTED" | "IN_TRANSIT" | "DELIVERED" = "IN_TRANSIT") {
  const people = await crew(ctx);
  const step = ticking(ctx);
  const officer = people.dispatch;
  await dispatch.gateIn(step(officer), shipmentNo);
  await dispatch.assignOutboundDock(step(officer), shipmentNo, dockCode);
  await dispatch.dockVehicle(step(officer, 120), shipmentNo);
  const shipment = await ctx.db.shipment.findUniqueOrThrow({
    where: { shipmentNo },
    include: { orders: { include: { customer: true } }, units: { include: { children: true } } },
  });
  const top = shipment.units.filter((u) => !u.parentId && u.status === "STAGED");
  const stops = dispatch.palletStops(shipment.orders, top);
  top.sort((a, b) => stops.get(b.id)!.last - stops.get(a.id)!.last);
  let position = 0;
  for (const unit of top) await dispatch.loadPallet(step(officer, 420), shipmentNo, unit.code, ++position);
  if (stopAt === "LOADING") return;
  const supervisor = { ...step(people.supervisor), at: step(people.supervisor).at };
  const short = await ctx.db.outboundOrder.findMany({ where: { shipmentId: shipment.id }, include: { lines: true } });
  const incomplete = short.some((o) => o.lines.some((l) => l.pickedQty < l.orderedQty));
  await dispatch.verifyLoad(incomplete ? supervisor : step(officer), shipmentNo, incomplete ? "Demo: stock shortage accepted by the supervisor" : undefined);
  await dispatch.sealVehicle(step(officer), shipmentNo, `SEAL-${shipmentNo.slice(-6)}`);
  await dispatch.documentShipment(step(officer, 180), shipmentNo);
  if (stopAt === "DOCUMENTED") return;
  await dispatch.dispatchShipment(step(officer), shipmentNo);
  if (stopAt !== "DELIVERED") return;
  await dispatch.arrive(step(officer, 2400), shipmentNo);
  for (const order of dispatch.stopsOf(shipment.orders)) {
    await dispatch.confirmDelivery(step(officer, 900), order.orderNo, { recipientRef: `${order.customer.code} receiving desk`, signature: "Demo confirmation" });
  }
}

/** Refreshes the stored stage of orders after bulk work. */
export async function refreshAll(ctx: Ctx, at = ctx.at) {
  for (const o of await ctx.db.outboundOrder.findMany({ where: { closedAt: null }, select: { id: true } })) await refreshOrder(ctx.db, o.id, at);
}

export const today = (at: Date) => dayKey(at);
