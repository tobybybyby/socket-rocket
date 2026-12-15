/**
 * Master data for the control modules. Additive and repeatable: it posts no stock movement and
 * never overwrites a value that has since been changed.
 */
import { FLEET, NOT_IN_FLEET } from "../../config/fleet";
import { MAINTENANCE_DAYS, QUARANTINE, ROSTER, RTV, SCHEDULE_BLOCKS, COUNT_DAYS, type StaffProfile } from "../../domain/control";
import type { PrismaClient } from "../../generated/prisma/client";
import type { Db } from "../inbound/core";

const DIRECT = ["RECEIVING_OPERATOR", "QC_INSPECTOR", "FORKLIFT_OPERATOR", "PICKER", "PACKING_VAS_OPERATOR", "DISPATCH_OFFICER"];

const NEW_USERS = [
  { code: "U027", name: "Demo Inventory Controller", role: "INVENTORY_CONTROLLER" },
  { code: "U028", name: "Demo Maintenance Technician", role: "MAINTENANCE_TECHNICIAN" },
  { code: "U029", name: "Demo Picker 10", role: "PICKER" },
  { code: "U030", name: "Demo Picker 11", role: "PICKER" },
  { code: "U031", name: "Demo Picker 12", role: "PICKER" },
  { code: "U032", name: "Demo Picker 13", role: "PICKER" },
] as const;

/** Zone and name of the documented equipment. */
const PLACES: Record<string, [string, string]> = {
  "Reach truck": ["Reserve racking", "Reach truck"], "Electric low-level truck": ["Pick line", "Electric low-level truck"],
  "Electric pallet jack": ["Staging and docks", "Electric pallet jack"], "Pick-and-pass conveyor": ["Pick line", "Picking conveyor"],
  "Pick-to-light": ["Carton flow", "Pick-to-light"], "Telescopic conveyor": ["Outbound dock", "Telescopic conveyor"],
  "QC scale": ["Receiving", "QC floor scale"], "Packing scale": ["Packing", "Packing scale"], "Label printer": ["Receiving", "Licence plate printer"],
};

/** Units the documents do not list; shown as demonstration equipment. */
const DEMO_EQUIPMENT = [
  { code: "RF-01", type: "Barcode scanner", name: "Barcode scanner", zone: "Pick line" },
  { code: "RF-02", type: "Barcode scanner", name: "Barcode scanner", zone: "Receiving" },
  { code: "RF-03", type: "Barcode scanner", name: "Barcode scanner", zone: "Outbound dock" },
  { code: "PRN-2", type: "Label printer", name: "Shipping label printer", zone: "Packing" },
  { code: "SCALE-02", type: "Packing scale", name: "Packing scale 2", zone: "Packing" },
];

/** Same rating and pole count, other maker's frame is not assumed: only these pairs may replace each other. */
const SUBSTITUTES = [
  { from: "WD-SW1-WH", to: "WD-SW2-WH", approval: true, note: "A 2-way switch can serve as a 1-way switch; the store must agree." },
  { from: "WD-PL2-WH", to: "WD-PL1-WH", approval: true, note: "Demonstration mapping; the store must agree." },
];

const PARAMETERS: [string, string, number, string][] = [
  ["quarantineAreaM2", "Quarantine area", QUARANTINE.areaM2, "m²"],
  ["quarantinePositions", "Quarantine pallet positions", QUARANTINE.positions, "positions"],
  ["quarantineTargetHours", "Quarantine decision target", QUARANTINE.targetHours, "hours"],
  ["rtvAreaM2", "Vendor-return area", RTV.areaM2, "m²"],
  ["rtvM2PerPallet", "Area per vendor-return pallet", RTV.m2PerPallet, "m²"],
  ["countDaysA", "Count interval, class A", COUNT_DAYS.A, "days"],
  ["countDaysB", "Count interval, class B", COUNT_DAYS.B, "days"],
  ["countDaysC", "Count interval, class C", COUNT_DAYS.C, "days"],
  ["slaHours_critical", "Resolution target, critical", 4, "hours"],
  ["slaHours_high", "Resolution target, high", 8, "hours"],
  ["slaHours_warning", "Resolution target, warning", 24, "hours"],
  ["conveyorSpeed", "Conveyor speed", 30, "m/min"],
];

export async function applyStaffing(db: Db, profile: StaffProfile) {
  const users = await db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } });
  const taken: Record<string, number> = {};
  for (const u of users) {
    const direct = DIRECT.includes(u.role);
    let onShift = true;
    const wanted = ROSTER[profile][u.role];
    if (direct && wanted !== undefined) {
      taken[u.role] = (taken[u.role] ?? 0) + 1;
      onShift = taken[u.role] <= wanted;
    }
    // Quality and receiving staff stay registered for their tasks but outside the pick-block count.
    await db.user.update({ where: { id: u.id }, data: { directLabour: direct, onShift } });
  }
  await db.systemMeta.upsert({ where: { key: "staffProfile" }, create: { key: "staffProfile", value: profile }, update: { value: profile } });
}

/** Marks units beyond the configured fleet, and brings them back if the count is raised. Nothing is deleted. */
export async function applyFleet(db: PrismaClient) {
  const jacks = await db.equipment.findMany({ where: { type: "Electric pallet jack" } });
  const open = new Set((await db.task.findMany({ where: { equipmentCode: { not: null }, status: { notIn: ["DONE", "CANCELLED"] } } })).map((t) => t.equipmentCode));
  for (const unit of jacks) {
    const wanted = Number(unit.code.split("-").at(-1)) <= FLEET.electricPalletTrucks;
    if (wanted && unit.status === NOT_IN_FLEET) await db.equipment.update({ where: { id: unit.id }, data: { status: "Available" } });
    if (!wanted && unit.status !== NOT_IN_FLEET && !open.has(unit.code)) {
      await db.equipment.update({ where: { id: unit.id }, data: { status: NOT_IN_FLEET, assignedUserId: null } });
    }
  }
}

export async function ensureControl(db: PrismaClient) {
  if (await db.systemMeta.findUnique({ where: { key: "controlSeeded" } })) {
    await applyFleet(db);
    return false;
  }
  for (const u of NEW_USERS) await db.user.upsert({ where: { code: u.code }, create: u, update: {} });
  // Relocation and independent recounts need two forklift operators.
  if ((await db.user.count({ where: { role: "FORKLIFT_OPERATOR", active: true } })) < 2) {
    await db.user.upsert({ where: { code: "U033" }, create: { code: "U033", name: "Demo Forklift Operator 2", role: "FORKLIFT_OPERATOR" }, update: {} });
  }
  await applyStaffing(db, "STANDARD");

  const now = new Date();
  for (const e of DEMO_EQUIPMENT) {
    await db.equipment.upsert({ where: { code: e.code }, create: { ...e, status: "Available", demoOnly: true, statusSince: now }, update: {} });
  }
  for (const [i, e] of (await db.equipment.findMany({ orderBy: { code: "asc" } })).entries()) {
    const [zone, name] = PLACES[e.type] ?? [e.zone ?? "Warehouse", e.name ?? e.type];
    await db.equipment.update({
      where: { id: e.id },
      data: {
        zone: e.zone ?? zone, name: e.name ?? name, statusSince: e.statusSince ?? now,
        // Spread over the coming weeks; intervals are demonstration values, not manufacturer advice.
        nextMaintenanceAt: e.nextMaintenanceAt ?? new Date(now.getTime() + (7 + ((i * 11) % (MAINTENANCE_DAYS[e.type] ?? 90))) * 86_400_000),
        batteryPct: ["Reach truck", "Electric low-level truck", "Electric pallet jack"].includes(e.type) ? (e.batteryPct ?? 55 + ((i * 17) % 45)) : e.batteryPct,
        spec: e.spec ?? (e.demoOnly ? "Demonstration unit, not in the reference documents" : "Reference design equipment; simulated"),
      },
    });
  }

  await db.location.updateMany({ where: { type: "RESERVE", caged: true, level: 1 }, data: { securedPick: true } });
  for (const b of SCHEDULE_BLOCKS) await db.scheduleBlock.deleteMany({ where: { code: b.code } });
  await db.scheduleBlock.createMany({ data: SCHEDULE_BLOCKS.map((b) => ({ ...b })) });

  for (const [key, label, value, unit] of PARAMETERS) {
    await db.designParameter.upsert({ where: { key }, create: { key, label, value: String(value), unit, status: "ASSUMPTION", source: "ASSUMPTIONS.md, Phase 5" }, update: {} });
  }
  for (const s of SUBSTITUTES) {
    const [from, to] = await Promise.all([db.sku.findUnique({ where: { code: s.from } }), db.sku.findUnique({ where: { code: s.to } })]);
    if (!from || !to) continue;
    await db.skuSubstitute.upsert({
      where: { skuId_substituteId: { skuId: from.id, substituteId: to.id } },
      create: { skuId: from.id, substituteId: to.id, numerator: 1, denominator: 1, customerApproval: s.approval, note: s.note },
      update: {},
    });
  }
  for (const r of await db.returnOrder.findMany({ where: { lines: { none: {} }, orderNo: { not: null } } })) {
    const order = await db.outboundOrder.findUnique({ where: { orderNo: r.orderNo! }, include: { lines: true } });
    const refused = order?.lines.filter((l) => l.rejectedQty > 0) ?? [];
    for (const l of refused) await db.returnLine.create({ data: { returnId: r.id, orderLineId: l.id, skuId: l.skuId, rejected: true, requestedQty: l.rejectedQty } });
  }
  await db.systemMeta.create({ data: { key: "controlSeeded", value: now.toISOString() } });
  await applyFleet(db);
  return true;
}
