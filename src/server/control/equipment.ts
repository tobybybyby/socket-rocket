/**
 * Equipment status, downtime, maintenance and the simulated warehouse control system (WCS).
 * The WMS decides what should happen; the WCS tells a device to do it and reports back. Nothing
 * here changes a stock balance, and no physical equipment is connected.
 */
import { EQUIPMENT_STATUS, MAINTENANCE_DAYS, UNAVAILABLE, WCS_LABEL, type EquipmentStatus } from "../../domain/control";
import { putSetting, setting } from "../outbound/core";
import { actor, audit, clearExceptions, code, fail, needReason, raise, type Ctx, type Db } from "./core";

const device = async (db: Db, deviceCode: string) =>
  (await db.equipment.findUnique({ where: { code: deviceCode } })) ?? fail("NOT_FOUND", `There is no equipment ${deviceCode}.`);

const openTask = (db: Db, equipmentCode: string) => db.task.findFirst({ where: { equipmentCode, status: { notIn: ["DONE", "CANCELLED"] } } });

async function setStatus(ctx: Ctx, id: number, status: EquipmentStatus, extra: object = {}) {
  await ctx.db.equipment.update({ where: { id }, data: { status, statusSince: ctx.at, ...extra } });
  await ctx.db.deviceEvent.create({ data: { equipmentId: id, occurredAt: ctx.at, type: "STATUS", payload: status, origin: ctx.origin } });
}

const DOWN_CATEGORY: Record<string, string> = { Fault: "FAILURE", Offline: "FAILURE", Maintenance: "PLANNED", Charging: "CHARGING" };

/** Opens or closes the downtime span that the status implies. */
async function track(ctx: Ctx, equipmentId: number, status: EquipmentStatus, reason?: string, workOrderId?: number) {
  const category = DOWN_CATEGORY[status];
  const open = await ctx.db.equipmentDowntime.findFirst({ where: { equipmentId, endedAt: null } });
  if (open && open.category !== category) await ctx.db.equipmentDowntime.update({ where: { id: open.id }, data: { endedAt: ctx.at } });
  if (category && open?.category !== category) await ctx.db.equipmentDowntime.create({ data: { equipmentId, category, startedAt: ctx.at, reason: reason ?? status, workOrderId } });
}

export async function reportFault(ctx: Ctx, deviceCode: string, description: string) {
  const user = await actor(ctx, "equipment.report");
  const reason = needReason(description);
  const e = await device(ctx.db, deviceCode);
  if (e.status === "Fault") fail("STATE", `${deviceCode} is already reported faulty.`);
  await setStatus(ctx, e.id, "Fault");
  await track(ctx, e.id, "Fault", reason);
  await raise(ctx, { kind: "EQUIPMENT_DOWN", severity: "high", entity: deviceCode, href: `/equipment?device=${deviceCode}`, detail: reason });
  const parent = await ctx.db.opsException.findFirstOrThrow({ where: { kind: "EQUIPMENT_DOWN", entity: deviceCode, resolvedAt: null } });
  // Work waiting on the machine is listed under the failure.
  for (const task of await ctx.db.task.findMany({ where: { equipmentCode: deviceCode, status: { notIn: ["DONE", "CANCELLED"] } } })) {
    await raise(ctx, { kind: "EQUIPMENT_TASK", severity: "warning", entity: `TSK-${task.id}`, href: `/inbound/task/${task.id}`, detail: `${task.type.toLowerCase()} task waits: ${deviceCode} has a fault.` });
    await ctx.db.opsException.updateMany({ where: { kind: "EQUIPMENT_TASK", entity: `TSK-${task.id}`, resolvedAt: null }, data: { parentId: parent.id } });
  }
  await audit(ctx.db, user, ctx.at, { action: "EQUIPMENT_FAULT", entityType: "Equipment", entityId: deviceCode, fromState: e.status, toState: "Fault", reason });
}

export async function changeStatus(ctx: Ctx, deviceCode: string, status: EquipmentStatus, note?: string) {
  const user = await actor(ctx, "equipment.report");
  if (!(EQUIPMENT_STATUS as readonly string[]).includes(status)) fail("STATUS", "Unknown status.");
  if (status === "Fault") return reportFault(ctx, deviceCode, note ?? "");
  const e = await device(ctx.db, deviceCode);
  if (["Fault", "Maintenance"].includes(e.status) && !UNAVAILABLE.includes(status)) fail("APPROVAL", `${deviceCode} returns to service only through an approved work order.`);
  await setStatus(ctx, e.id, status, ["Available", "Charging", "Offline", "Maintenance"].includes(status) ? { assignedUserId: null } : {});
  await track(ctx, e.id, status, note);
  await audit(ctx.db, user, ctx.at, { action: "EQUIPMENT_STATUS", entityType: "Equipment", entityId: deviceCode, fromState: e.status, toState: status, reason: note });
}

export async function assignEquipment(ctx: Ctx, deviceCode: string, userId: number | null) {
  const user = await actor(ctx, "equipment.manage", "inbound.supervise");
  const e = await device(ctx.db, deviceCode);
  if (userId === null) {
    // Releasing a faulty unit does not make it usable; only an approved work order does.
    if (UNAVAILABLE.includes(e.status)) await ctx.db.equipment.update({ where: { id: e.id }, data: { assignedUserId: null } });
    else await setStatus(ctx, e.id, "Available", { assignedUserId: null });
  } else {
    if (UNAVAILABLE.includes(e.status)) fail("UNAVAILABLE", `${deviceCode} is ${e.status.toLowerCase()} and cannot be assigned.`);
    if (e.assignedUserId && e.assignedUserId !== userId) fail("DOUBLE_BOOKED", `${deviceCode} is already assigned.`);
    if (await openTask(ctx.db, deviceCode)) fail("DOUBLE_BOOKED", `${deviceCode} has an open task.`);
    const person = (await ctx.db.user.findUnique({ where: { id: userId } })) ?? fail("NOT_FOUND", "There is no such person.");
    if (!person.active || !person.onShift) fail("RESOURCE", `${person.name} is not on shift.`);
    const other = await ctx.db.equipment.findFirst({ where: { assignedUserId: userId, type: e.type, id: { not: e.id } } });
    if (other) fail("DOUBLE_BOOKED", `${person.name} already has ${other.code}.`);
    await setStatus(ctx, e.id, "Assigned", { assignedUserId: userId });
  }
  await audit(ctx.db, user, ctx.at, { action: "EQUIPMENT_ASSIGN", entityType: "Equipment", entityId: deviceCode, toState: userId === null ? "Released" : "Assigned" });
}

// ───────────── Maintenance ─────────────

export async function createWorkOrder(ctx: Ctx, input: { deviceCode: string; category: "PREVENTIVE" | "CORRECTIVE" | "INSPECTION"; condition: string; priority?: string; technician?: string; plannedStart?: Date; estCostVnd?: number }) {
  const user = await actor(ctx, "maintenance.manage");
  const e = await device(ctx.db, input.deviceCode);
  const condition = needReason(input.condition);
  const open = await ctx.db.maintenanceOrder.findFirst({ where: { equipmentId: e.id, category: input.category, status: { in: ["PLANNED", "IN_PROGRESS", "AWAITING_APPROVAL"] } } });
  if (open) fail("DUPLICATE", `${open.code} is already open for ${e.code}.`);
  const number = code("WO", (await ctx.db.maintenanceOrder.count()) + 1);
  await ctx.db.maintenanceOrder.create({
    data: {
      code: number, equipmentId: e.id, category: input.category, condition, priority: input.priority ?? "Normal", technician: input.technician || null,
      plannedStart: input.plannedStart ?? ctx.at, estCostVnd: input.estCostVnd || null, createdById: user.id, createdAt: ctx.at,
    },
  });
  await audit(ctx.db, user, ctx.at, { action: "WORK_ORDER_CREATE", entityType: "Maintenance", entityId: number, toState: "Planned", detail: `${e.code}: ${condition}` });
  return number;
}

const workOrder = async (db: Db, number: string) => {
  const wo = (await db.maintenanceOrder.findUnique({ where: { code: number } })) ?? fail("NOT_FOUND", `There is no work order ${number}.`);
  return { ...wo, equipment: await db.equipment.findUniqueOrThrow({ where: { id: wo.equipmentId } }) };
}

export async function startWork(ctx: Ctx, number: string) {
  const user = await actor(ctx, "maintenance.manage");
  const wo = await workOrder(ctx.db, number);
  if (wo.status !== "PLANNED") fail("STATE", `${number} is not waiting to start.`);
  if (await openTask(ctx.db, wo.equipment.code)) fail("DOUBLE_BOOKED", `${wo.equipment.code} has an open task; finish or move it first.`);
  await ctx.db.maintenanceOrder.update({ where: { code: number }, data: { status: "IN_PROGRESS", actualStart: ctx.at, technician: wo.technician ?? (await ctx.db.user.findUniqueOrThrow({ where: { id: user.id } })).name } });
  await setStatus(ctx, wo.equipmentId, "Maintenance", { assignedUserId: null });
  // A repair keeps counting as failure time; planned work counts as planned time.
  if (wo.category !== "CORRECTIVE") await track(ctx, wo.equipmentId, "Maintenance", wo.condition, wo.id);
  else await ctx.db.equipmentDowntime.updateMany({ where: { equipmentId: wo.equipmentId, endedAt: null }, data: { workOrderId: wo.id } });
  await audit(ctx.db, user, ctx.at, { action: "WORK_ORDER_START", entityType: "Maintenance", entityId: number, fromState: "Planned", toState: "In progress" });
}

export async function completeWork(ctx: Ctx, number: string, resolution: string) {
  const user = await actor(ctx, "maintenance.manage");
  needReason(resolution);
  const wo = await workOrder(ctx.db, number);
  if (wo.status !== "IN_PROGRESS") fail("STATE", `${number} is not in progress.`);
  await ctx.db.maintenanceOrder.update({ where: { code: number }, data: { status: "AWAITING_APPROVAL", completedAt: ctx.at, resolution } });
  await audit(ctx.db, user, ctx.at, { action: "WORK_ORDER_COMPLETE", entityType: "Maintenance", entityId: number, fromState: "In progress", toState: "Awaiting return to service", reason: resolution });
}

/** A second person confirms that the machine is safe to use again. */
export async function approveReturnToService(ctx: Ctx, number: string) {
  const user = await actor(ctx, "maintenance.manage", "inbound.supervise");
  const wo = await workOrder(ctx.db, number);
  if (wo.status !== "AWAITING_APPROVAL") fail("STATE", `${number} is not waiting for approval.`);
  const person = await ctx.db.user.findUniqueOrThrow({ where: { id: user.id } });
  if (wo.technician === person.name) fail("SELF_APPROVAL", "The technician does not approve their own return to service.");
  await ctx.db.maintenanceOrder.update({ where: { code: number }, data: { status: "CLOSED", approvedById: user.id, approvedAt: ctx.at } });
  await setStatus(ctx, wo.equipmentId, "Available", { nextMaintenanceAt: new Date(ctx.at.getTime() + (MAINTENANCE_DAYS[wo.equipment.type] ?? 90) * 86_400_000) });
  await ctx.db.equipmentDowntime.updateMany({ where: { equipmentId: wo.equipmentId, endedAt: null }, data: { endedAt: ctx.at } });
  await clearExceptions(ctx.db, ctx.at, "EQUIPMENT_DOWN", wo.equipment.code, `Returned to service by ${number}`);
  const children = await ctx.db.opsException.findMany({ where: { kind: "EQUIPMENT_TASK", resolvedAt: null, parentId: { not: null } } });
  for (const child of children) {
    const parent = await ctx.db.opsException.findUnique({ where: { id: child.parentId! } });
    if (parent?.entity === wo.equipment.code) await clearExceptions(ctx.db, ctx.at, "EQUIPMENT_TASK", child.entity, `${wo.equipment.code} is back`);
  }
  if (wo.equipment.code === "CONV-01" && (await setting(ctx.db, "conveyorState")) === "FAULT") await setConveyor(ctx, "RECOVERY");
  await audit(ctx.db, user, ctx.at, { action: "RETURN_TO_SERVICE", entityType: "Equipment", entityId: wo.equipment.code, fromState: "Maintenance", toState: "Available", detail: number });
}

// ───────────── Simulated WCS ─────────────

export const CONVEYOR_STATES = ["RUNNING", "PAUSED", "CONGESTED", "STATION_DOWN", "FAULT", "MANUAL", "RECOVERY"] as const;
export type ConveyorState = (typeof CONVEYOR_STATES)[number];
export const CONVEYOR_LABEL: Record<ConveyorState, string> = {
  RUNNING: "Running", PAUSED: "Paused", CONGESTED: "Congested", STATION_DOWN: "Station unavailable", FAULT: "Conveyor unavailable", MANUAL: "Manual fallback active", RECOVERY: "Recovery",
};

const FINAL = ["COMPLETED", "FAILED", "TIMED_OUT", "CANCELLED"];
const NEXT: Record<string, string[]> = {
  CREATED: ["SUBMITTED", "CANCELLED"],
  SUBMITTED: ["ACKNOWLEDGED", "FAILED", "TIMED_OUT", "CANCELLED"],
  ACKNOWLEDGED: ["EXECUTING", "COMPLETED", "FAILED", "TIMED_OUT", "CANCELLED"],
  EXECUTING: ["COMPLETED", "FAILED", "TIMED_OUT", "CANCELLED"],
};

/** The same correlation ID always means the same command, so a repeated request creates nothing. */
export async function sendCommand(ctx: Ctx, input: { deviceCode: string; command: string; taskRef?: string; correlationId: string }) {
  await actor(ctx, "equipment.manage", "inventory.pick", "inventory.pack", "outbound.supervise");
  const existing = await ctx.db.wcsCommand.findUnique({ where: { correlationId: input.correlationId } });
  if (existing) return existing;
  const e = await device(ctx.db, input.deviceCode);
  const down = UNAVAILABLE.includes(e.status);
  const number = code("WCS", (await ctx.db.wcsCommand.count()) + 1, 6);
  const made = await ctx.db.wcsCommand.create({
    data: {
      code: number, deviceCode: e.code, command: input.command, taskRef: input.taskRef, correlationId: input.correlationId,
      status: down ? "FAILED" : "SUBMITTED", createdAt: ctx.at, completedAt: down ? ctx.at : null, error: down ? `${e.code} is ${e.status.toLowerCase()}` : null,
    },
  });
  if (down) await raise(ctx, { kind: "WCS_FAILURE", severity: "high", entity: number, href: "/equipment/wcs", detail: `${input.command} to ${e.code} failed: ${e.status}.` });
  return made;
}

/** Records a device answer. An answer already recorded, or a late one, changes nothing. */
export async function deviceReply(ctx: Ctx, number: string, status: "ACKNOWLEDGED" | "EXECUTING" | "COMPLETED" | "FAILED" | "TIMED_OUT" | "CANCELLED", error?: string) {
  await actor(ctx, "equipment.manage", "inventory.pick", "inventory.pack", "outbound.supervise");
  const c = (await ctx.db.wcsCommand.findUnique({ where: { code: number } })) ?? fail("NOT_FOUND", `There is no command ${number}.`);
  if (c.status === status || FINAL.includes(c.status) || !NEXT[c.status]?.includes(status)) return c;
  const ms = Math.max(0, ctx.at.getTime() - c.createdAt.getTime());
  const updated = await ctx.db.wcsCommand.update({
    where: { code: number },
    data: {
      status, error: error ?? null,
      ...(status === "ACKNOWLEDGED" ? { acknowledgedAt: ctx.at, responseMs: ms } : {}),
      ...(FINAL.includes(status) ? { completedAt: ctx.at } : {}),
    },
  });
  if (status === "FAILED" || status === "TIMED_OUT") {
    await raise(ctx, { kind: "WCS_FAILURE", severity: "high", entity: number, href: "/equipment/wcs", detail: `${c.command} to ${c.deviceCode}: ${error ?? status.toLowerCase()}.` });
  }
  return updated;
}

export async function retryCommand(ctx: Ctx, number: string) {
  const user = await actor(ctx, "equipment.manage", "outbound.supervise");
  const c = (await ctx.db.wcsCommand.findUnique({ where: { code: number } })) ?? fail("NOT_FOUND", `There is no command ${number}.`);
  if (!["FAILED", "TIMED_OUT"].includes(c.status)) fail("STATE", "Only a failed command is sent again.");
  const e = await device(ctx.db, c.deviceCode);
  if (UNAVAILABLE.includes(e.status)) fail("UNAVAILABLE", `${e.code} is still ${e.status.toLowerCase()}.`);
  await ctx.db.wcsCommand.update({ where: { code: number }, data: { status: "SUBMITTED", retries: { increment: 1 }, error: null, completedAt: null, createdAt: ctx.at } });
  await clearExceptions(ctx.db, ctx.at, "WCS_FAILURE", number, "Command sent again");
  await audit(ctx.db, user, ctx.at, { action: "WCS_RETRY", entityType: "WCS", entityId: number, toState: "Submitted", detail: WCS_LABEL });
}

/** A fault holds the open commands and records downtime; picking continues by cart. Stock is untouched. */
export async function setConveyor(ctx: Ctx, state: ConveyorState) {
  const user = await actor(ctx, "equipment.manage", "outbound.supervise", "inventory.pick");
  if (!CONVEYOR_STATES.includes(state)) fail("STATE", "Unknown conveyor state.");
  const before = (await setting(ctx.db, "conveyorState")) ?? "RUNNING";
  const conveyor = await ctx.db.equipment.findUnique({ where: { code: "CONV-01" } });
  await putSetting(ctx.db, "conveyorState", state);
  if (conveyor) {
    const status: EquipmentStatus = state === "FAULT" || state === "MANUAL" ? "Fault" : state === "PAUSED" ? "Paused" : "Operating";
    if (conveyor.status !== "Maintenance" || status !== "Fault") await setStatus(ctx, conveyor.id, status);
    if (status === "Fault") await track(ctx, conveyor.id, "Fault", "Conveyor unavailable (simulated)");
    else await ctx.db.equipmentDowntime.updateMany({ where: { equipmentId: conveyor.id, endedAt: null }, data: { endedAt: ctx.at } });
  }
  if (state === "FAULT") {
    await raise(ctx, { kind: "CONVEYOR_FAULT", severity: "critical", entity: "CONV-01", href: "/equipment/conveyor", detail: "Conveyor stopped (simulated). Cartons stay where they are. Pick by cart: 6 to 8 cartons, one customer each, manual scans." });
    await ctx.db.wcsCommand.updateMany({ where: { deviceCode: "CONV-01", status: { in: ["SUBMITTED", "ACKNOWLEDGED", "EXECUTING"] } }, data: { status: "CANCELLED", completedAt: ctx.at, resolution: "Held for the conveyor fault" } });
  }
  if (state === "RUNNING" || state === "RECOVERY") await clearExceptions(ctx.db, ctx.at, "CONVEYOR_FAULT", "CONV-01", "Conveyor restarted");
  await audit(ctx.db, user, ctx.at, { action: "CONVEYOR_STATE", entityType: "Equipment", entityId: "CONV-01", fromState: before, toState: state, detail: WCS_LABEL });
}

// ───────────── Simulated scale and pick-to-light ─────────────

export const SCALE_CONDITIONS = { NORMAL: "Normal reading", UNDER: "Underweight", OVER: "Overweight", MISSING: "No reading", UNAVAILABLE: "Scale unavailable", INVALID: "Invalid reading" } as const;
export type ScaleCondition = keyof typeof SCALE_CONDITIONS;

/** A test reading. It is only a device event: it never verifies a carton and never changes stock. */
export async function simulateReading(ctx: Ctx, deviceCode: string, condition: ScaleCondition, expectedKg: number) {
  await actor(ctx, "equipment.manage", "outbound.supervise", "inventory.pack");
  if (!(condition in SCALE_CONDITIONS)) fail("CONDITION", "Choose a test condition.");
  if (!(expectedKg > 0)) fail("QUANTITY", "Enter the expected weight.");
  if (condition === "UNAVAILABLE") {
    const e = await device(ctx.db, deviceCode);
    if (!UNAVAILABLE.includes(e.status)) await changeStatus(ctx, deviceCode, "Offline", "Simulated scale outage");
  }
  const sent = await sendCommand(ctx, { deviceCode, command: "WEIGH", taskRef: `expected ${expectedKg.toFixed(2)} kg`, correlationId: `${deviceCode}-WEIGH-${ctx.at.getTime()}-${condition}` });
  if (sent.status === "FAILED") return { ok: false, text: `${deviceCode} is unavailable. No result; verify by the authorised alternative.` };
  await deviceReply(ctx, sent.code, "ACKNOWLEDGED");
  if (condition === "MISSING") {
    await deviceReply(ctx, sent.code, "TIMED_OUT", "No reading received");
    return { ok: false, text: "No reading. The carton stays unverified." };
  }
  if (condition === "INVALID") {
    await deviceReply(ctx, sent.code, "FAILED", "Negative reading");
    return { ok: false, text: "Invalid reading (below zero). Zero the scale and weigh again." };
  }
  const measured = expectedKg * (condition === "UNDER" ? 0.94 : condition === "OVER" ? 1.06 : 1.004);
  await deviceReply(ctx, sent.code, "COMPLETED");
  const pct = ((measured - expectedKg) / expectedKg) * 100;
  await ctx.db.wcsCommand.update({ where: { code: sent.code }, data: { resolution: `${measured.toFixed(2)} kg, ${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%: ${Math.abs(pct) <= 2 ? "within" : "outside"} ±2%` } });
  return { ok: Math.abs(pct) <= 2, text: `${measured.toFixed(2)} kg against ${expectedKg.toFixed(2)} kg: ${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%, ${Math.abs(pct) <= 2 ? "within" : "outside"} tolerance.` };
}

/** Lights a lane for an open pick. The pick itself is confirmed by the normal scans. */
export async function lightLane(ctx: Ctx, allocationId: number, fault = false) {
  const a = await ctx.db.allocation.findUniqueOrThrow({ where: { id: allocationId }, include: { location: true } });
  const sent = await sendCommand(ctx, { deviceCode: "PTL-01", command: "PTL_ACTIVATE", taskRef: `PT-${a.id} ${a.location.code}`, correlationId: `PTL-${a.id}` });
  if (fault) return deviceReply(ctx, sent.code, "FAILED", `Light at ${a.location.code} did not respond`);
  return deviceReply(ctx, sent.code, "ACKNOWLEDGED");
}
