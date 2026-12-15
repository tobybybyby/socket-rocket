/** The two daily waves: which orders, when, released by a supervisor and staffed from the pickers. */
import { labourHours, MINUTES, noLines, PICK_RATE, WAVES, type Method } from "../../domain/outbound";
import { actor, atHour, audit, fail, inTx, raise, refreshOrder, type Ctx, type Tx } from "./core";
import { evaluateWithin } from "./replenishment";

export async function ensureWaves(tx: Tx, day: string) {
  const rows = [];
  for (const w of WAVES) {
    const code = `W${w.seq}-${day.replaceAll("-", "")}`;
    rows.push(
      await tx.wave.upsert({
        where: { code },
        update: {},
        create: {
          code, seq: w.seq, day, status: "DRAFT", stage: "PLANNING",
          pickStartAt: atHour(day, w.pickStart), loadStartAt: atHour(day, w.loadStart), departBy: atHour(day, w.departBy),
        },
      }),
    );
  }
  return rows;
}

/** Shares the unplanned orders of a delivery day: the most urgent 30% to wave 1, the rest to wave 2. */
export async function planWaves(ctx: Ctx, day: string) {
  const user = await actor(ctx, "outbound.supervise");
  return inTx(ctx, async (tx) => {
    const [first, second] = await ensureWaves(tx, day);
    const orders = await tx.outboundOrder.findMany({
      where: { waveId: null, confirmedAt: { not: null }, releasedAt: null, stage: { not: "CANCELLED" }, dueAt: { lte: atHour(day, 23.99) } },
      include: { customer: true },
      orderBy: [{ priority: "asc" }, { dueAt: "asc" }, { routeCode: "asc" }, { orderNo: "asc" }],
    });
    // A released wave takes no more orders by itself.
    const open = [first, second].filter((w) => w.stage === "PLANNING");
    if (!open.length) fail("STATE", "Both waves of that day are already released. Add urgent orders to a wave by hand.");
    const already = await tx.outboundOrder.count({ where: { waveId: first.id } });
    const total = orders.length + already + (await tx.outboundOrder.count({ where: { waveId: second.id } }));
    let room = first.stage === "PLANNING" ? Math.max(0, Math.round(total * WAVES[0].share) - already) : 0;
    for (const order of orders) {
      const wave = room > 0 ? first : open.at(-1)!;
      room--;
      await tx.outboundOrder.update({ where: { id: order.id }, data: { waveId: wave.id } });
    }
    await audit(tx, user, ctx.at, { action: "WAVE_PLAN", entityType: "Wave", entityId: day, detail: `${orders.length} orders` });
    return orders.length;
  });
}

async function waveByCode(tx: Tx, code: string) {
  return (await tx.wave.findUnique({ where: { code } })) ?? fail("NOT_FOUND", `There is no wave ${code}.`);
}

export async function moveOrderToWave(ctx: Ctx, orderNo: string, waveCode: string | null, urgent = false) {
  const user = await actor(ctx, "outbound.supervise");
  return inTx(ctx, async (tx) => {
    const order = (await tx.outboundOrder.findUnique({ where: { orderNo } })) ?? fail("NOT_FOUND", `There is no order ${orderNo}.`);
    if (order.releasedAt) fail("STATE", "The order is already released and cannot change wave.");
    const wave = waveCode ? await waveByCode(tx, waveCode) : null;
    if (wave?.stage === "CLOSED") fail("STATE", `${wave.code} is closed.`);
    await tx.outboundOrder.update({ where: { id: order.id }, data: { waveId: wave?.id ?? null, priority: urgent ? 1 : order.priority } });
    await audit(tx, user, ctx.at, { action: "WAVE_ORDER", entityType: "Order", entityId: orderNo, toState: wave?.code ?? "no wave" });
  });
}

/** Active pickers who are not on a break. */
export const availablePickers = (tx: Tx) => tx.user.findMany({ where: { role: "PICKER", active: true, onShift: true, onBreak: false }, orderBy: { code: "asc" } });

/** Gives each order's lines of one method to one person, always the least loaded. */
export async function assignWithin(tx: Tx, waveId: number, userIds: number[]) {
  const open = await tx.allocation.findMany({
    where: { status: "OPEN", line: { outboundOrder: { waveId, releasedAt: { not: null } } } },
    include: { line: true },
    orderBy: [{ method: "asc" }, { id: "asc" }],
  });
  const forklifts = await tx.user.findMany({ where: { role: "FORKLIFT_OPERATOR", active: true, onBreak: false } });
  const groups = new Map<string, typeof open>();
  for (const a of open) {
    const key = `${a.method}|${a.line?.outboundOrderId}`;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const load = new Map<number, number>();
  const minutes = (a: (typeof open)[number]) =>
    a.method === "PALLET" ? MINUTES.PALLET : a.method === "KIT" ? MINUTES.KIT_PICK : 60 / PICK_RATE[a.method as keyof typeof PICK_RATE];
  for (const rows of groups.values()) {
    const pool = rows[0].method === "PALLET" && forklifts.length ? forklifts.map((f) => f.id) : userIds;
    if (!pool.length) continue;
    const who = [...pool].sort((a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0))[0];
    load.set(who, (load.get(who) ?? 0) + rows.reduce((n, a) => n + minutes(a), 0));
    await tx.allocation.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { assigneeId: who } });
  }
  return open.length;
}

export async function assignWorkers(ctx: Ctx, waveCode: string, userIds: number[]) {
  const user = await actor(ctx, "outbound.supervise");
  if (!userIds.length) fail("WORKERS", "Choose at least one picker.");
  return inTx(ctx, async (tx) => {
    const wave = await waveByCode(tx, waveCode);
    const pickers = await tx.user.findMany({ where: { id: { in: userIds }, role: "PICKER", active: true, onShift: true, onBreak: false } });
    if (!pickers.length) fail("WORKERS", "None of those people is an available picker.");
    const n = await assignWithin(tx, wave.id, pickers.map((p) => p.id));
    await audit(tx, user, ctx.at, { action: "WAVE_ASSIGN", entityType: "Wave", entityId: waveCode, detail: `${pickers.length} pickers, ${n} pick tasks` });
    return n;
  });
}

/**
 * Releases the orders of a wave to the floor. An order that cannot be completed stays behind
 * unless the supervisor chooses to ship it short. Missing kits become work orders.
 */
export async function releaseWave(ctx: Ctx, waveCode: string, options: { allowShort?: boolean } = {}) {
  const user = await actor(ctx, "outbound.supervise");
  return inTx(ctx, async (tx) => {
    const wave = await waveByCode(tx, waveCode);
    if (wave.stage === "CLOSED") fail("STATE", `${wave.code} is closed.`);
    const orders = await tx.outboundOrder.findMany({
      where: { waveId: wave.id, releasedAt: null, holdReason: null, stage: { not: "CANCELLED" } },
      include: { lines: { include: { sku: true } } },
    });
    if (!orders.length) fail("EMPTY", `${wave.code} has no orders waiting to be released.`);
    let released = 0;
    const held: string[] = [];
    for (const order of orders) {
      const missing = order.lines.filter((l) => l.shortQty > 0 && l.sku.pickType !== "KIT");
      const reserved = order.lines.reduce((n, l) => n + l.allocatedQty, 0);
      if (!order.allocatedAt || (missing.length && !options.allowShort) || (reserved === 0 && !order.lines.some((l) => l.sku.pickType === "KIT"))) {
        held.push(order.orderNo);
        continue;
      }
      for (const line of order.lines.filter((l) => l.sku.pickType === "KIT" && l.shortQty > 0)) {
        const count = await tx.kitWorkOrder.count();
        await tx.kitWorkOrder.create({
          data: { code: `KWO-${String(count + 1).padStart(4, "0")}`, kitSkuId: line.skuId, quantity: line.shortQty, orderNo: order.orderNo, createdAt: ctx.at, plannedAt: wave.loadStartAt ?? ctx.at },
        });
      }
      await tx.outboundOrder.update({ where: { id: order.id }, data: { releasedAt: ctx.at, status: "RELEASED" } });
      released++;
    }
    for (const orderNo of held) {
      await raise(ctx, { kind: "ORDER_HELD_BACK", entity: orderNo, href: `/orders/${orderNo}`, detail: `Not released with ${wave.code}: stock is missing. Allocate again or release it short.` });
    }
    if (!released) return { released, held: held.length, tasks: 0 };
    await tx.wave.update({ where: { id: wave.id }, data: { stage: "RELEASED", status: "RELEASED", releasedAt: wave.releasedAt ?? ctx.at } });
    await assignWithin(tx, wave.id, (await availablePickers(tx)).map((p) => p.id));
    for (const order of orders) await refreshOrder(tx, order.id, ctx.at);
    const tasks = await evaluateWithin(tx, ctx, { reference: wave.code });
    await audit(tx, user, ctx.at, { action: "WAVE_RELEASE", entityType: "Wave", entityId: wave.code, detail: `${released} orders, ${held.length} held back, ${tasks} refill tasks` });
    return { released, held: held.length, tasks };
  });
}

export async function setWaveState(ctx: Ctx, waveCode: string, action: "pause" | "resume" | "close") {
  const user = await actor(ctx, "outbound.supervise");
  return inTx(ctx, async (tx) => {
    const wave = await waveByCode(tx, waveCode);
    const next = action === "pause" ? "PAUSED" : action === "resume" ? "RELEASED" : "CLOSED";
    if (action === "pause" && wave.stage !== "RELEASED") fail("STATE", "Only a released wave can be paused.");
    if (action === "resume" && wave.stage !== "PAUSED") fail("STATE", "The wave is not paused.");
    if (action === "close") {
      const unfinished = await tx.outboundOrder.count({ where: { waveId: wave.id, dispatchedAt: null, releasedAt: { not: null }, stage: { not: "CANCELLED" } } });
      if (unfinished) fail("OPEN_ORDERS", `${unfinished} released orders have not been dispatched.`);
    }
    await tx.wave.update({ where: { id: wave.id }, data: { stage: next, closedAt: next === "CLOSED" ? ctx.at : null, status: next === "CLOSED" ? "COMPLETED" : "RELEASED" } });
    await audit(tx, user, ctx.at, { action: "WAVE_STATE", entityType: "Wave", entityId: waveCode, fromState: wave.stage, toState: next });
  });
}

/** Lines and labour still to do, from the actual allocation rows. */
export function workload(rows: { method: string; status: string }[]) {
  const total = noLines();
  const done = noLines();
  for (const a of rows) {
    if (a.status === "RELEASED") continue;
    const key = a.method as Method;
    if (key === "COMPONENT") continue;
    total[key]++;
    if (a.status === "PICKED") done[key]++;
  }
  const remaining = noLines();
  for (const key of Object.keys(total) as (keyof typeof total)[]) remaining[key] = total[key] - done[key];
  return { total, done, hours: labourHours(total), remainingHours: labourHours(remaining) };
}
