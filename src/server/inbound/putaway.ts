/** Put-away tasks: recommend and reserve a position, then pick up, travel, scan and confirm. */
import { ACTIVE_TASKS, refNo, type TaskState } from "../../domain/inbound";
import { checkPutaway } from "../../domain/putaway";
import { recommend, type Position } from "../../domain/putaway-engine";
import { can } from "../../domain/rbac";
import { actor, audit, fail, locationByCode, needReason, raise, type Ctx, type Db } from "./core";
import { postWithin } from "../ledger";

export const taskNo = (id: number) => refNo("PT", id);

export async function loadPositions(db: Db): Promise<Position[]> {
  const [locations, reservations] = await Promise.all([
    db.location.findMany({ where: { type: "RESERVE" }, include: { balances: { select: { id: true } } } }),
    db.locationReservation.findMany(),
  ]);
  const reserved = new Set(reservations.map((r) => r.locationCode));
  return locations.map((l) => ({
    code: l.code, rackRow: l.rackRow!, bay: l.bay!, level: l.level!, position: l.position!, caged: l.caged, blocked: l.blocked,
    maintenance: l.maintenance, occupied: l.balances.length > 0, reserved: reserved.has(l.code),
  }));
}

/** The pallet on a licence plate, as the put-away rules see it. */
export async function palletProfile(db: Db, lpnCode: string) {
  const balances = await db.inventoryBalance.findMany({ where: { lpn: { code: lpnCode } }, include: { sku: true, location: true, lot: true } });
  if (!balances.length) return null;
  const { sku } = balances[0];
  const quantity = balances.reduce((n, b) => n + b.quantity, 0);
  const rows = await db.location.findMany({ where: { type: "RESERVE", balances: { some: { skuId: sku.id } } }, select: { rackRow: true } });
  return {
    sku, lot: balances[0].lot, location: balances[0].location, status: balances[0].status, quantity,
    profile: { skuCode: sku.code, family: sku.family, fragile: sku.fragile, weightKg: quantity * sku.unitWeightKg, velocity: sku.velocityClass, rowsWithSku: rows.map((r) => r.rackRow!) },
  };
}

export async function recommendationsFor(db: Db, lpnCode: string, keep?: string | null) {
  const pallet = await palletProfile(db, lpnCode);
  if (!pallet) return { pallet: null, candidates: [] };
  // The position already held for this pallet still counts as available to it.
  const positions = (await loadPositions(db)).map((p) => (p.code === keep ? { ...p, reserved: false } : p));
  return { pallet, candidates: recommend(pallet.profile, positions) };
}

/** Creates the task and holds the best position. Without a lawful position it is blocked, never forced. */
export async function createPutawayTask(ctx: Ctx, lpnCode: string, priority = 50) {
  const active = await ctx.db.task.findFirst({ where: { type: "PUTAWAY", lpnCode, status: { notIn: ["DONE", "CANCELLED"] } } });
  if (active) return active;
  const { pallet, candidates } = await recommendationsFor(ctx.db, lpnCode);
  if (!pallet) fail("NOT_FOUND", `${lpnCode} holds no stock.`);
  const best = candidates[0];
  const task = await ctx.db.$transaction(async (tx) => {
    const created = await tx.task.create({
      data: {
        type: "PUTAWAY", status: best ? "OPEN" : "EXCEPTION", priority, lpnCode, skuCode: pallet.sku.code, quantity: pallet.quantity,
        fromCode: pallet.location.code, toCode: best?.code, createdAt: ctx.at, exceptionNote: best ? null : "No eligible reserve position",
      },
    });
    if (best) await tx.locationReservation.create({ data: { locationCode: best.code, taskId: created.id, createdAt: ctx.at } });
    return created;
  });
  if (!best) await raise(ctx, { kind: "NO_LOCATION", severity: "critical", entity: taskNo(task.id), href: `/inbound/task/${task.id}`, detail: `No eligible position for ${lpnCode} (${Math.round(pallet.profile.weightKg)} kg).` });
  return task;
}

async function taskFor(ctx: Ctx, id: number, ...states: TaskState[]) {
  const task = await ctx.db.task.findUnique({ where: { id }, include: { assignee: true } });
  if (!task || task.type !== "PUTAWAY") fail("NOT_FOUND", "There is no such put-away task.");
  if (states.length && !states.includes(task.status as TaskState)) fail("STATE", `Not possible while ${taskNo(id)} is “${task.status.replaceAll("_", " ").toLowerCase()}”.`);
  return task;
}

/** The assignee does their own steps; supervisors may act for them. */
async function worker(ctx: Ctx, task: { assigneeId: number | null; id: number }) {
  const user = await actor(ctx, "inventory.putaway");
  if (task.assigneeId !== user.id && !can(user.role, "inbound.supervise")) fail("FORBIDDEN", `${taskNo(task.id)} is assigned to someone else.`);
  return user;
}

const note = (ctx: Ctx, user: Parameters<typeof audit>[1], id: number, action: string, from: string, to: string, extra: { reason?: string; detail?: string } = {}) =>
  audit(ctx.db, user, ctx.at, { action, entityType: "Task", entityId: taskNo(id), fromState: from, toState: to, ...extra });

export async function assignTask(ctx: Ctx, id: number, input: { assigneeCode?: string; equipmentCode?: string } = {}) {
  const user = await actor(ctx, "inventory.putaway");
  const task = await taskFor(ctx, id, "OPEN", "ASSIGNED", "ACCEPTED");
  const busy = await ctx.db.task.findMany({ where: { type: "PUTAWAY", status: { in: ACTIVE_TASKS }, id: { not: id } } });
  const operators = await ctx.db.user.findMany({ where: { role: "FORKLIFT_OPERATOR", active: true }, orderBy: { code: "asc" } });
  const free = operators.filter((o) => !o.onBreak && !busy.some((t) => t.assigneeId === o.id));
  const assignee = input.assigneeCode ? await ctx.db.user.findUnique({ where: { code: input.assigneeCode } }) : (free.find((o) => o.id === user.id) ?? free[0]);
  const trucks = await ctx.db.equipment.findMany({ where: { type: "Reach truck" }, orderBy: { code: "asc" } });
  const truck = input.equipmentCode ? trucks.find((t) => t.code === input.equipmentCode) : trucks.find((t) => t.status === "Available" && !busy.some((b) => b.equipmentCode === t.code));
  if (!assignee) fail("RESOURCE", "No forklift operator is free.");
  if (!can(assignee.role, "inventory.putaway")) fail("RESOURCE", `${assignee.name} may not put away.`);
  if (assignee.id !== user.id) await actor(ctx, "inbound.supervise");
  if (assignee.onBreak) fail("RESOURCE", `${assignee.name} is on a break.`);
  if (busy.some((t) => t.assigneeId === assignee.id)) fail("RESOURCE", `${assignee.name} already has an active task.`);
  if (!truck) {
    await raise(ctx, { kind: "EQUIPMENT", severity: "high", entity: taskNo(id), href: `/inbound/task/${id}`, detail: "No reach truck is available for put-away." });
    fail("RESOURCE", "No reach truck is available.");
  }
  if (truck.status !== "Available") fail("RESOURCE", `${truck.code} is ${truck.status.toLowerCase()}.`);
  if (busy.some((t) => t.equipmentCode === truck.code)) fail("RESOURCE", `${truck.code} is on another task.`);
  await ctx.db.task.update({ where: { id }, data: { status: "ASSIGNED", assigneeId: assignee.id, equipmentCode: truck.code } });
  await note(ctx, user, id, task.assigneeId ? "TASK_REASSIGN" : "TASK_ASSIGN", task.status, "ASSIGNED", { detail: `${assignee.name}, ${truck.code}` });
}

export async function overrideDestination(ctx: Ctx, id: number, code: string, reason: string) {
  const user = await actor(ctx, "inbound.supervise");
  const task = await taskFor(ctx, id, "OPEN", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "TRAVELLING", "EXCEPTION");
  needReason(reason);
  const target = (await loadPositions(ctx.db)).find((p) => p.code === code.trim().toUpperCase());
  if (!target) fail("NOT_FOUND", "That is not a reserve position.");
  if (target.blocked) fail("BLOCKED", `${target.code} is ${target.maintenance ? "under maintenance" : "blocked"}.`);
  if (target.occupied) fail("OCCUPIED", `${target.code} is occupied.`);
  if (target.reserved && target.code !== task.toCode) fail("RESERVED", `${target.code} is reserved for another task.`);
  const pallet = await palletProfile(ctx.db, task.lpnCode!);
  checkPutaway(pallet!.profile, target);
  await ctx.db.$transaction(async (tx) => {
    await tx.locationReservation.deleteMany({ where: { taskId: id } });
    await tx.locationReservation.create({ data: { locationCode: target.code, taskId: id, createdAt: ctx.at } });
    await tx.task.update({ where: { id }, data: { toCode: target.code, overrideReason: reason, ...(task.status === "EXCEPTION" && { status: "OPEN", exceptionNote: null }) } });
  });
  await note(ctx, user, id, "TASK_OVERRIDE", task.status, task.status === "EXCEPTION" ? "OPEN" : task.status, { reason, detail: `${task.toCode ?? "none"} → ${target.code}` });
}

export async function acceptTask(ctx: Ctx, id: number) {
  const task = await taskFor(ctx, id, "ASSIGNED");
  const user = await worker(ctx, task);
  await ctx.db.task.update({ where: { id }, data: { status: "ACCEPTED", acceptedAt: ctx.at } });
  await note(ctx, user, id, "TASK_ACCEPT", "ASSIGNED", "ACCEPTED");
}

export async function scanSource(ctx: Ctx, id: number, scan: string) {
  const task = await taskFor(ctx, id, "ACCEPTED");
  const user = await worker(ctx, task);
  if (scan.trim().toUpperCase() !== task.lpnCode) {
    await raise(ctx, { kind: "WRONG_LPN", entity: taskNo(id), href: `/inbound/task/${id}`, detail: `Scanned ${scan.trim().toUpperCase()}; the task is for ${task.lpnCode}.` });
    fail("WRONG_LPN", `Wrong pallet. Scan ${task.lpnCode} at ${task.fromCode}.`);
  }
  await ctx.db.task.update({ where: { id }, data: { status: "IN_PROGRESS", startedAt: ctx.at } });
  await note(ctx, user, id, "TASK_START", "ACCEPTED", "IN_PROGRESS", { detail: `${task.lpnCode} scanned` });
}

/** Confirms the source and that the forks hold the pallet: stock moves onto the truck, not yet available. */
export async function pickUp(ctx: Ctx, id: number, locationScan: string) {
  const task = await taskFor(ctx, id, "IN_PROGRESS");
  const user = await worker(ctx, task);
  if (locationScan.trim().toUpperCase() !== task.fromCode) fail("WRONG_SOURCE", `The pallet is at ${task.fromCode}. Scan that location.`);
  const pallet = await palletProfile(ctx.db, task.lpnCode!);
  if (!pallet) fail("NOT_FOUND", `${task.lpnCode} holds no stock.`);
  const from = await locationByCode(ctx.db, task.fromCode!);
  const truck = await locationByCode(ctx.db, task.equipmentCode!);
  const lpn = await ctx.db.lpn.findUniqueOrThrow({ where: { code: task.lpnCode! } });
  await ctx.db.$transaction(async (tx) => {
    const movement = await postWithin(tx, {
      type: "TRANSFER", operatorId: user.id, skuId: pallet.sku.id, lotId: pallet.lot.id, quantity: pallet.quantity, fromLocationId: from.id,
      toLocationId: truck.id, fromStatus: "AWAITING_PUTAWAY", toStatus: "IN_TRANSIT", lpnId: lpn.id, toLpnId: lpn.id,
      referenceType: "PUTAWAY_TASK", referenceId: taskNo(id), idempotencyKey: `pickup-${id}`, origin: ctx.origin, occurredAt: ctx.at,
    });
    await tx.task.update({ where: { id }, data: { status: "TRAVELLING", pickedUpAt: ctx.at } });
    await tx.inboundPallet.updateMany({ where: { lpnCode: task.lpnCode! }, data: { stagingCode: null } });
    await audit(tx, user, ctx.at, { action: "TASK_PICKUP", entityType: "Task", entityId: taskNo(id), fromState: "IN_PROGRESS", toState: "TRAVELLING", quantity: pallet.quantity, transactionId: movement.id });
  });
}

export async function scanDestination(ctx: Ctx, id: number, scan: string) {
  const task = await taskFor(ctx, id, "TRAVELLING");
  const user = await worker(ctx, task);
  const code = scan.trim().toUpperCase();
  if (code !== task.toCode) {
    await raise(ctx, { kind: "WRONG_LOCATION", severity: "high", entity: taskNo(id), href: `/inbound/task/${id}`, detail: `Scanned ${code}; expected ${task.toCode}. Nothing was posted.` });
    await note(ctx, user, id, "SCAN_REJECTED", "TRAVELLING", "TRAVELLING", { detail: `Scanned ${code}` });
    fail("WRONG_LOCATION", `Wrong location. Take ${task.lpnCode} to ${task.toCode} and scan its label.`);
  }
  await ctx.db.task.update({ where: { id }, data: { status: "AWAITING_CONFIRMATION" } });
  await ctx.db.opsException.updateMany({ where: { kind: "WRONG_LOCATION", entity: taskNo(id), resolvedAt: null }, data: { resolvedAt: ctx.at, resolution: "Correct location scanned" } });
  await note(ctx, user, id, "TASK_AT_DESTINATION", "TRAVELLING", "AWAITING_CONFIRMATION", { detail: code });
}

export async function confirmPlacement(ctx: Ctx, id: number) {
  const task = await taskFor(ctx, id, "AWAITING_CONFIRMATION", "DONE");
  const user = await worker(ctx, task);
  // A repeated confirmation changes nothing.
  if (task.status === "DONE") return;
  const pallet = await palletProfile(ctx.db, task.lpnCode!);
  if (!pallet) fail("NOT_FOUND", `${task.lpnCode} holds no stock.`);
  const truck = await locationByCode(ctx.db, task.equipmentCode!);
  const to = await locationByCode(ctx.db, task.toCode!);
  const lpn = await ctx.db.lpn.findUniqueOrThrow({ where: { code: task.lpnCode! } });
  await ctx.db.$transaction(async (tx) => {
    // The posting service checks eligibility again: block, occupancy, weight and level.
    const movement = await postWithin(tx, {
      type: "PUTAWAY", operatorId: user.id, skuId: pallet.sku.id, lotId: pallet.lot.id, quantity: pallet.quantity, fromLocationId: truck.id,
      toLocationId: to.id, fromStatus: "IN_TRANSIT", toStatus: "AVAILABLE", lpnId: lpn.id, toLpnId: lpn.id,
      referenceType: "PUTAWAY_TASK", referenceId: taskNo(id), idempotencyKey: `putaway-${id}`, origin: ctx.origin, occurredAt: ctx.at,
    });
    await tx.locationReservation.deleteMany({ where: { taskId: id } });
    await tx.task.update({ where: { id }, data: { status: "DONE", completedAt: ctx.at } });
    await tx.inboundPallet.updateMany({ where: { OR: [{ lpnCode: task.lpnCode! }, { code: task.referenceId ?? "-" }], availableAt: null }, data: { availableAt: ctx.at } });
    await tx.labourActivity.create({ data: { userId: task.assigneeId!, activity: "Put-away", startedAt: task.acceptedAt ?? ctx.at, endedAt: ctx.at, units: pallet.quantity, origin: ctx.origin } });
    await audit(tx, user, ctx.at, { action: "TASK_COMPLETE", entityType: "Task", entityId: taskNo(id), fromState: "AWAITING_CONFIRMATION", toState: "DONE", quantity: pallet.quantity, transactionId: movement.id });
  });
}

export async function pauseTask(ctx: Ctx, id: number) {
  const task = await taskFor(ctx, id, ...ACTIVE_TASKS);
  const user = await worker(ctx, task);
  const paused = !!task.pausedAt;
  await ctx.db.task.update({
    where: { id },
    data: paused ? { pausedAt: null, pausedMinutes: task.pausedMinutes + Math.round((ctx.at.getTime() - task.pausedAt!.getTime()) / 60_000) } : { pausedAt: ctx.at },
  });
  await note(ctx, user, id, paused ? "TASK_RESUME" : "TASK_PAUSE", task.status, task.status);
}

export async function cancelTask(ctx: Ctx, id: number, reason: string) {
  const user = await actor(ctx, "inbound.supervise");
  const task = await taskFor(ctx, id, "OPEN", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "EXCEPTION");
  needReason(reason);
  await ctx.db.$transaction([
    ctx.db.locationReservation.deleteMany({ where: { taskId: id } }),
    ctx.db.task.update({ where: { id }, data: { status: "CANCELLED", exceptionNote: reason } }),
  ]);
  await note(ctx, user, id, "TASK_CANCEL", task.status, "CANCELLED", { reason });
}
