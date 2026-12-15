/** ASN, dock appointments, gate, dock and unloading. Nothing here moves stock. */
import { dayStart } from "../../domain/period";
import { INBOUND, INBOUND_DOCKS, refNo, type VisitStatus } from "../../domain/inbound";
import { actor, audit, fail, freeStaging, needReason, raise, type Ctx } from "./core";

export interface AsnInput {
  asnNo?: string;
  poNo: string;
  supplierId: number;
  expectedAt: Date;
  vehiclePlate?: string;
  unloadMethod?: "PALLETISED" | "FLOOR_LOADED";
  lines: { skuId: number; lotNo?: string; quantity: number; pallets?: number }[];
}

export async function createAsn(ctx: Ctx, input: AsnInput) {
  const user = await actor(ctx, "yard.manage", "inventory.receive");
  if (!input.lines.length) fail("LINES", "An ASN needs at least one product line.");
  if (!input.poNo.trim()) fail("PO", "Give the purchase order number.");
  const skus = await ctx.db.sku.findMany({ where: { id: { in: input.lines.map((l) => l.skuId) } } });
  let shipmentKg = 0;
  const lines = input.lines.map((line) => {
    const sku = skus.find((s) => s.id === line.skuId) ?? fail("SKU", "Unknown product.");
    if (!sku.active) fail("SKU", `${sku.code} is discontinued.`);
    if (sku.supplierId !== input.supplierId) fail("SUPPLIER", `${sku.code} is not supplied by this supplier.`);
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) fail("QUANTITY", "Quantities are whole numbers above zero.");
    const minimum = Math.ceil(line.quantity / sku.unitsPerPallet);
    const pallets = line.pallets ?? minimum;
    if (pallets < minimum) fail("PALLETS", `${line.quantity} of ${sku.code} needs at least ${minimum} pallets.`);
    shipmentKg += line.quantity * sku.unitWeightKg;
    return { skuId: sku.id, lotNo: line.lotNo?.trim().toUpperCase() || null, expectedQty: line.quantity, expectedCartons: Math.ceil(line.quantity / sku.unitsPerCarton), expectedPallets: pallets };
  });
  const asnNo = input.asnNo?.trim().toUpperCase() || refNo("ASN", (await ctx.db.inboundOrder.count()) + 1001);
  if (await ctx.db.inboundOrder.findUnique({ where: { asnNo } })) fail("DUPLICATE", `${asnNo} already exists.`);
  const order = await ctx.db.inboundOrder.create({
    data: {
      asnNo, poNo: input.poNo.trim().toUpperCase(), supplierId: input.supplierId, status: "EXPECTED", expectedAt: input.expectedAt,
      vehiclePlate: input.vehiclePlate?.trim().toUpperCase() || null, unloadMethod: input.unloadMethod ?? "PALLETISED",
      packaging: input.unloadMethod === "FLOOR_LOADED" ? "Loose cartons" : "Palletised cartons",
      shipmentKg: Math.round(shipmentKg), origin: ctx.origin, lines: { create: lines },
    },
    include: { lines: true },
  });
  await audit(ctx.db, user, ctx.at, { action: "ASN_CREATE", entityType: "ASN", entityId: asnNo, toState: "Expected", detail: `${lines.length} line(s), PO ${order.poNo}` });
  return order;
}

/** Minutes after midnight, Vietnam time. */
const clockMinutes = (at: Date) => Math.round((at.getTime() - dayStart(at.getTime())) / 60_000);
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

export interface AppointmentInput {
  id?: number;
  dockCode: string;
  startsAt: Date;
  minutes?: number;
  asnNo?: string;
  overrideReason?: string;
}

export async function saveAppointment(ctx: Ctx, input: AppointmentInput) {
  const user = await actor(ctx, "yard.manage");
  if (!(INBOUND_DOCKS as readonly string[]).includes(input.dockCode)) fail("DOCK", "Inbound appointments use dock I1 or I2.");
  const minutes = input.minutes ?? INBOUND.slotMinutes;
  if (!(minutes >= 30 && minutes <= 480)) fail("DURATION", "A slot lasts between 30 minutes and 8 hours.");
  const endsAt = new Date(input.startsAt.getTime() + minutes * 60_000);
  const from = clockMinutes(input.startsAt);
  const outside = from < toMinutes(INBOUND.window.from) || from + minutes > toMinutes(INBOUND.window.to);
  if (outside) {
    if (!input.overrideReason) fail("WINDOW", `Trucks are planned ${INBOUND.window.from}–${INBOUND.window.to}. A supervisor may override with a reason.`);
    await actor(ctx, "inbound.supervise");
    needReason(input.overrideReason);
  }
  const clash = await ctx.db.dockAppointment.findFirst({
    where: { dockCode: input.dockCode, status: "BOOKED", id: { not: input.id ?? 0 }, startsAt: { lt: endsAt }, endsAt: { gt: input.startsAt } },
  });
  if (clash) fail("OVERLAP", `Dock ${input.dockCode} is already booked in that time (${refNo("APT", clash.id)}).`);

  const asn = input.asnNo ? await ctx.db.inboundOrder.findUnique({ where: { asnNo: input.asnNo.trim().toUpperCase() }, include: { lines: true } }) : null;
  if (input.asnNo && !asn) fail("NOT_FOUND", `There is no ASN ${input.asnNo}.`);
  const data = {
    dockCode: input.dockCode, startsAt: input.startsAt, endsAt, inboundOrderId: asn?.id ?? null,
    expectedPallets: asn?.lines.reduce((n, l) => n + l.expectedPallets, 0) ?? 0, note: input.overrideReason || null,
  };
  if (input.id) {
    const current = await ctx.db.dockAppointment.findUniqueOrThrow({ where: { id: input.id } });
    if (current.status !== "BOOKED") fail("STATE", "Only a booked appointment can be changed.");
  }
  const saved = input.id
    ? await ctx.db.dockAppointment.update({ where: { id: input.id }, data })
    : await ctx.db.dockAppointment.create({ data });
  await audit(ctx.db, user, ctx.at, {
    action: input.id ? "APPOINTMENT_CHANGE" : "APPOINTMENT_BOOK", entityType: "Appointment", entityId: refNo("APT", saved.id),
    toState: "Booked", detail: `${input.dockCode}, ${minutes} min${asn ? `, ${asn.asnNo}` : ""}`, reason: input.overrideReason || undefined,
  });
  return saved;
}

export async function cancelAppointment(ctx: Ctx, id: number, reason: string) {
  const user = await actor(ctx, "yard.manage");
  needReason(reason);
  const a = await ctx.db.dockAppointment.findUniqueOrThrow({ where: { id }, include: { visits: true } });
  if (a.status !== "BOOKED" || a.visits.some((v) => v.status !== "REJECTED")) fail("STATE", "The vehicle has arrived or the appointment is closed.");
  await ctx.db.dockAppointment.update({ where: { id }, data: { status: "CANCELLED", note: reason } });
  await audit(ctx.db, user, ctx.at, { action: "APPOINTMENT_CANCEL", entityType: "Appointment", entityId: refNo("APT", id), fromState: "Booked", toState: "Cancelled", reason });
}

// ── Vehicles ──

async function vehicle(ctx: Ctx, id: number, ...allowed: VisitStatus[]) {
  const v = await ctx.db.vehicleVisit.findUnique({ where: { id }, include: { inboundOrder: { include: { lines: { include: { sku: true } } } }, pallets: true } });
  if (!v) fail("NOT_FOUND", "There is no such vehicle visit.");
  if (allowed.length && !allowed.includes(v.status as VisitStatus)) fail("STATE", `Not possible while the vehicle is “${v.status.replaceAll("_", " ").toLowerCase()}”.`);
  return v;
}

type User = Awaited<ReturnType<typeof actor>>;

async function move(
  ctx: Ctx,
  user: User,
  v: { id: number; status: string },
  data: Record<string, unknown> & { status?: VisitStatus },
  action: string,
  extra: { reason?: string; detail?: string } = {},
) {
  await ctx.db.vehicleVisit.update({ where: { id: v.id }, data });
  await audit(ctx.db, user, ctx.at, { action, entityType: "Vehicle", entityId: String(v.id), fromState: v.status, toState: data.status ?? v.status, ...extra });
}

export async function recordArrival(ctx: Ctx, input: { plateNo: string; asnNo?: string; driverRef?: string; notes?: string }) {
  const user = await actor(ctx, "yard.manage");
  const plateNo = input.plateNo.trim().toUpperCase();
  if (!plateNo) fail("PLATE", "Enter the vehicle registration.");
  const onSite = await ctx.db.vehicleVisit.findFirst({ where: { plateNo, status: { notIn: ["GATE_OUT", "REJECTED"] } } });
  if (onSite) fail("DUPLICATE", `${plateNo} is already on site.`);
  const asn = input.asnNo ? await ctx.db.inboundOrder.findUnique({ where: { asnNo: input.asnNo.trim().toUpperCase() }, include: { appointments: true, visits: true } }) : null;
  if (asn && asn.visits.some((x) => x.status !== "REJECTED")) fail("DUPLICATE", `${asn.asnNo} already has a vehicle.`);
  const appointment = asn?.appointments.find((a) => a.status === "BOOKED");
  // Without a known ASN and a booking the vehicle waits for authorisation.
  const verified = !!asn && asn.status === "EXPECTED" && !!appointment;
  const v = await ctx.db.vehicleVisit.create({
    data: {
      plateNo, gateCode: "Gate 2", status: verified ? "ARRIVED" : "UNVERIFIED", gateInAt: ctx.at, driverRef: input.driverRef?.trim() || null,
      notes: input.notes?.trim() || null, inboundOrderId: asn?.id, appointmentId: appointment?.id, origin: ctx.origin,
    },
  });
  await audit(ctx.db, user, ctx.at, { action: "GATE_ARRIVAL", entityType: "Vehicle", entityId: String(v.id), toState: v.status, detail: `${plateNo}${asn ? `, ${asn.asnNo}` : ""}` });
  const href = `/yard/visit/${v.id}`;
  const late = appointment ? Math.round((ctx.at.getTime() - appointment.startsAt.getTime()) / 60_000) : 0;
  if (!verified) {
    await raise(ctx, { kind: asn ? "UNSCHEDULED" : "MISSING_ASN", severity: "high", entity: plateNo, href, detail: asn ? "Vehicle arrived without a booked appointment." : "Vehicle arrived with no known ASN. Do not receive." });
  } else if (late > INBOUND.lateMinutes) {
    await raise(ctx, { kind: "LATE_ARRIVAL", entity: plateNo, href, detail: `Arrived ${late} minutes after its slot started.` });
  }
  return v;
}

export async function confirmCheckIn(ctx: Ctx, id: number, input: { sealNo: string; driverRef?: string; supplierVerified: boolean; notes?: string }) {
  const user = await actor(ctx, "yard.manage");
  const v = await vehicle(ctx, id, "ARRIVED");
  if (!input.supplierVerified) fail("VERIFY", "Confirm that the supplier matches the ASN.");
  if (!input.sealNo.trim()) fail("SEAL", "Record the seal reference, or “no seal”.");
  await move(ctx, user, v, { status: "WAITING", checkedInAt: ctx.at, sealNo: input.sealNo.trim(), driverRef: input.driverRef?.trim() || v.driverRef, notes: input.notes?.trim() || v.notes }, "GATE_CHECK_IN");
}

export async function authoriseVehicle(ctx: Ctx, id: number, asnNo: string, reason: string) {
  const user = await actor(ctx, "inbound.supervise");
  const v = await vehicle(ctx, id, "UNVERIFIED");
  needReason(reason);
  const asn = await ctx.db.inboundOrder.findUnique({ where: { asnNo: asnNo.trim().toUpperCase() }, include: { visits: true } });
  if (!asn || asn.status !== "EXPECTED") fail("ASN", "Authorisation needs an expected ASN. Create it first.");
  if (asn.visits.some((x) => x.id !== id && x.status !== "REJECTED")) fail("DUPLICATE", `${asn.asnNo} already has a vehicle.`);
  await move(ctx, user, v, { status: "ARRIVED", inboundOrderId: asn.id }, "GATE_AUTHORISE", { reason, detail: asn.asnNo });
  await ctx.db.opsException.updateMany({ where: { entity: v.plateNo, kind: { in: ["UNSCHEDULED", "MISSING_ASN"] }, resolvedAt: null }, data: { resolvedAt: ctx.at, resolution: reason } });
}

export async function rejectVehicle(ctx: Ctx, id: number, reason: string) {
  const user = await actor(ctx, "inbound.supervise");
  const v = await vehicle(ctx, id, "UNVERIFIED", "ARRIVED", "WAITING");
  needReason(reason);
  await move(ctx, user, v, { status: "REJECTED", departedAt: ctx.at }, "GATE_REJECT", { reason });
  await ctx.db.opsException.updateMany({ where: { entity: v.plateNo, resolvedAt: null }, data: { resolvedAt: ctx.at, resolution: reason } });
}

export async function setPriority(ctx: Ctx, id: number, priority: number, reason: string) {
  const user = await actor(ctx, "inbound.supervise");
  const v = await vehicle(ctx, id, "ARRIVED", "WAITING");
  needReason(reason);
  if (!(Number.isInteger(priority) && priority >= 1 && priority <= 99)) fail("PRIORITY", "Priority is 1 (first) to 99.");
  await move(ctx, user, v, { priority, priorityReason: reason }, "QUEUE_PRIORITY", { reason, detail: `${v.priority} → ${priority}` });
}

export async function assignDock(ctx: Ctx, id: number, dockCode: string) {
  const user = await actor(ctx, "yard.manage");
  const v = await vehicle(ctx, id, "WAITING");
  if (!(INBOUND_DOCKS as readonly string[]).includes(dockCode)) fail("DOCK", "Inbound vehicles use dock I1 or I2.");
  await ctx.db.$transaction(async (tx) => {
    const door = await tx.location.findUniqueOrThrow({ where: { code: `DOCK-${dockCode}` } });
    if (door.blocked) fail("BLOCKED", `Dock ${dockCode} is ${door.maintenance ? "under maintenance" : "blocked"}.`);
    const other = await tx.vehicleVisit.findFirst({ where: { dockCode, dockReleasedAt: null, status: { notIn: ["GATE_OUT", "REJECTED"] } } });
    if (other) fail("OCCUPIED", `Dock ${dockCode} is taken by ${other.plateNo}.`);
    await tx.vehicleVisit.update({ where: { id }, data: { status: "DOCK_ASSIGNED", dockCode, dockAssignedAt: ctx.at } });
  });
  await audit(ctx.db, user, ctx.at, { action: "DOCK_ASSIGN", entityType: "Vehicle", entityId: String(id), fromState: v.status, toState: "DOCK_ASSIGNED", detail: dockCode });
}

export async function confirmDocking(ctx: Ctx, id: number) {
  const user = await actor(ctx, "inventory.receive", "yard.manage");
  const v = await vehicle(ctx, id, "DOCK_ASSIGNED");
  await move(ctx, user, v, { status: "DOCKED", dockedAt: ctx.at }, "DOCKED");
}

/** Two unloaders and one pallet truck per active dock. */
export async function startUnloading(ctx: Ctx, id: number) {
  const user = await actor(ctx, "inventory.receive");
  const v = await vehicle(ctx, id, "DOCKED");
  const busy = await ctx.db.vehicleVisit.findMany({ where: { status: "UNLOADING" } });
  const taken = new Set(busy.flatMap((b) => [...(b.crew?.split(",") ?? []), b.equipmentCode]));
  const people = await ctx.db.user.findMany({ where: { role: "RECEIVING_OPERATOR", active: true, onBreak: false }, orderBy: { code: "asc" } });
  const crew = people.filter((p) => !taken.has(p.code)).slice(0, 2);
  const trucks = await ctx.db.equipment.findMany({ where: { type: "Electric pallet jack", status: "Available" }, orderBy: { code: "asc" } });
  const truck = trucks.find((t) => !taken.has(t.code));
  if (!crew.length || !truck) {
    await raise(ctx, { kind: "EQUIPMENT", severity: "high", entity: v.plateNo, href: `/yard/visit/${id}`, detail: !truck ? "No electric pallet truck is available for unloading." : "No unloading operator is free." });
    fail("RESOURCE", !truck ? "No electric pallet truck is available." : "No unloading operator is free.");
  }
  await move(ctx, user, v, { status: "UNLOADING", unloadStartedAt: ctx.at, crew: crew.map((c) => c.code).join(","), equipmentCode: truck.code }, "UNLOAD_START", { detail: `${crew.map((c) => c.name).join(", ")} with ${truck.code}` });
}

export async function pauseUnloading(ctx: Ctx, id: number, reason: string) {
  const user = await actor(ctx, "inventory.receive", "inbound.supervise");
  const v = await vehicle(ctx, id, "UNLOADING");
  if (v.pausedAt) {
    await move(ctx, user, v, { pausedAt: null, delayReason: null, pausedMinutes: v.pausedMinutes + Math.round((ctx.at.getTime() - v.pausedAt.getTime()) / 60_000) }, "UNLOAD_RESUME");
  } else {
    needReason(reason);
    await move(ctx, user, v, { pausedAt: ctx.at, delayReason: reason }, "UNLOAD_PAUSE", { reason });
  }
}

/** One pallet off the vehicle onto a free staging spot. It becomes stock only when receiving is confirmed. */
export async function unloadPallet(ctx: Ctx, id: number, extra = false) {
  const user = await actor(ctx, "inventory.receive");
  const v = await vehicle(ctx, id, "UNLOADING");
  if (v.pausedAt) fail("PAUSED", "Unloading is paused. Resume it first.");
  const lines = v.inboundOrder!.lines;
  const unloaded = (lineId: number) => v.pallets.filter((p) => p.lineId === lineId && !p.parentId);
  let line = lines.find((l) => unloaded(l.id).length < l.expectedPallets);
  if (!line) {
    if (!extra) fail("ALL_UNLOADED", "Every expected pallet is off the vehicle. Record an extra pallet only for an excess delivery.");
    line = lines[lines.length - 1];
    await raise(ctx, { kind: "EXCESS", entity: v.inboundOrder!.asnNo, href: `/inbound/asn/${v.inboundOrder!.asnNo}`, detail: "More pallets delivered than the ASN lists." });
  }
  const [spot] = await freeStaging(ctx.db);
  if (!spot) {
    await raise(ctx, { kind: "STAGING_FULL", severity: "critical", entity: "Inbound staging", href: "/inbound/receiving", detail: `All ${INBOUND.stagingPositions} staging positions are occupied. Unloading must wait.` });
    fail("STAGING_FULL", `All ${INBOUND.stagingPositions} staging positions are occupied. Put pallets away first.`);
  }
  const remaining = line.expectedQty - unloaded(line.id).reduce((n, p) => n + p.plannedQty, 0);
  const planned = Math.max(1, Math.min(line.sku.unitsPerPallet, remaining > 0 ? remaining : line.sku.unitsPerPallet));
  const pallet = await ctx.db.$transaction(async (tx) => {
    const created = await tx.inboundPallet.create({
      data: { code: `TMP-${id}-${v.pallets.length + 1}-${ctx.at.getTime()}`, lineId: line.id, visitId: id, stagingCode: spot.code, plannedQty: planned, unloadedAt: ctx.at },
    });
    return tx.inboundPallet.update({ where: { id: created.id }, data: { code: refNo("RCV", created.id, 6) } });
  });
  await ctx.db.opsException.updateMany({ where: { kind: "STAGING_FULL", resolvedAt: null }, data: { resolvedAt: ctx.at, resolution: "Unloading resumed" } });
  await audit(ctx.db, user, ctx.at, { action: "PALLET_UNLOAD", entityType: "Vehicle", entityId: String(id), detail: `${pallet.code} to ${spot.code}`, quantity: planned });
  return pallet;
}

export async function completeUnloading(ctx: Ctx, id: number, shortReason?: string) {
  const user = await actor(ctx, "inventory.receive");
  const v = await vehicle(ctx, id, "UNLOADING");
  const lines = v.inboundOrder!.lines;
  const short = lines.filter((l) => v.pallets.filter((p) => p.lineId === l.id && !p.parentId).length < l.expectedPallets);
  if (short.length) {
    needReason(shortReason);
    await ctx.db.inboundLine.updateMany({ where: { id: { in: short.map((l) => l.id) } }, data: { discrepancyReason: shortReason } });
    await raise(ctx, { kind: "SHORT", entity: v.inboundOrder!.asnNo, href: `/inbound/asn/${v.inboundOrder!.asnNo}`, detail: `Fewer pallets delivered than the ASN lists: ${shortReason}` });
  }
  await move(ctx, user, v, { status: "DOCUMENTATION", unloadEndedAt: ctx.at, pausedAt: null }, "UNLOAD_COMPLETE", { reason: shortReason || undefined });
}

/** Paperwork is signed once every unloaded pallet has been received. Inspection may still be running. */
export async function completeDocumentation(ctx: Ctx, id: number) {
  const user = await actor(ctx, "inventory.receive");
  const v = await vehicle(ctx, id, "DOCUMENTATION");
  const open = v.pallets.filter((p) => !p.receivedAt);
  if (open.length) fail("NOT_RECEIVED", `${open.length} pallet(s) still need receiving confirmation.`);
  for (const line of v.inboundOrder!.lines) {
    const got = v.pallets.filter((p) => p.lineId === line.id).reduce((n, p) => n + (p.receivedQty ?? 0), 0);
    if (got !== line.expectedQty) {
      const kind = got < line.expectedQty ? "SHORT" : "EXCESS";
      if (!line.discrepancyReason) {
        await ctx.db.inboundLine.update({ where: { id: line.id }, data: { discrepancyReason: `${kind === "SHORT" ? "Short" : "Excess"} delivery at receiving` } });
      }
      await raise(ctx, { kind, entity: v.inboundOrder!.asnNo, href: `/inbound/asn/${v.inboundOrder!.asnNo}`, detail: `${line.sku.code}: expected ${line.expectedQty}, received ${got}.` });
    }
  }
  await move(ctx, user, v, { status: "DOCUMENTED", documentedAt: ctx.at }, "DOCUMENTS_DONE");
  await ctx.db.inboundOrder.update({ where: { id: v.inboundOrderId! }, data: { status: "COMPLETED" } });
  if (v.appointmentId) await ctx.db.dockAppointment.update({ where: { id: v.appointmentId }, data: { status: "COMPLETED" } });
}

export async function releaseDock(ctx: Ctx, id: number) {
  const user = await actor(ctx, "inventory.receive", "yard.manage");
  const v = await vehicle(ctx, id, "DOCUMENTED");
  if (v.dockReleasedAt) fail("STATE", "The dock is already free.");
  await move(ctx, user, v, { dockReleasedAt: ctx.at }, "DOCK_RELEASE", { detail: v.dockCode ?? "" });
}

export async function gateOut(ctx: Ctx, id: number) {
  const user = await actor(ctx, "yard.manage");
  const v = await vehicle(ctx, id, "DOCUMENTED");
  await move(ctx, user, v, { status: "GATE_OUT", departedAt: ctx.at, dockReleasedAt: v.dockReleasedAt ?? ctx.at }, "GATE_OUT");
}

/** A problem noticed at a dock or in the yard that no rule catches by itself. */
export async function reportException(ctx: Ctx, id: number, detail: string) {
  const user = await actor(ctx, "inventory.receive", "yard.manage", "inbound.supervise");
  const v = await vehicle(ctx, id);
  needReason(detail);
  await raise(ctx, { kind: "REPORTED", severity: "high", entity: v.plateNo, href: `/yard/visit/${id}`, detail });
  await ctx.db.vehicleVisit.update({ where: { id }, data: { delayReason: detail } });
  await audit(ctx.db, user, ctx.at, { action: "EXCEPTION_REPORT", entityType: "Vehicle", entityId: String(id), reason: detail });
}
