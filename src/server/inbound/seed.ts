/**
 * Adds what the inbound module needs to a seeded database. Safe to run again: it only adds,
 * and it leaves every existing record and transaction as it is.
 */
import type { PrismaClient } from "../../generated/prisma/client";
import { dayStart } from "../../domain/period";
import { newFlow, runFlow, type FlowSpec } from "./flow";
import { createPutawayTask } from "./putaway";
import type { Ctx } from "./core";
import * as yard from "./yard";

const KEY = "inboundSeed";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const EXTRA_USERS = [
  { code: "U012", name: "Demo Forklift Operator 2", role: "FORKLIFT_OPERATOR" },
  { code: "U013", name: "Demo Receiving Operator 2", role: "RECEIVING_OPERATOR" },
  { code: "U014", name: "Demo Receiving Operator 3", role: "RECEIVING_OPERATOR" },
  { code: "U015", name: "Demo Receiving Operator 4", role: "RECEIVING_OPERATOR" },
] as const;

const EQUIPMENT = [
  { code: "TC-1", type: "Telescopic conveyor", status: "Available" },
  { code: "QCS-1", type: "QC floor scale", status: "Simulated" },
  { code: "PRN-1", type: "LPN label printer", status: "Simulated" },
];

/** Past deliveries, so inbound measures have something to measure. */
const HISTORY: (Omit<FlowSpec, "plate"> & { daysAgo: number; hour: number })[] = [
  { daysAgo: 9, hour: 9, supplierCode: "SUP-DEVICE", lines: [{ sku: "WD-SK3-WH", pallets: 2 }, { sku: "WD-PL3-WH", pallets: 2 }], dockPreference: "I1", arrivalOffset: -6 },
  { daysAgo: 6, hour: 10, supplierCode: "SUP-IMPORT", lines: [{ sku: "CB-MCB-1P16", pallets: 5 }], dockPreference: "I2", arrivalOffset: 48 },
  { daysAgo: 4, hour: 9, supplierCode: "SUP-WIRE", lines: [{ sku: "WR-CV25-RD", pallets: 3 }], dockPreference: "I1", arrivalOffset: 4 },
  { daysAgo: 2, hour: 13, supplierCode: "SUP-DEVICE", lines: [{ sku: "WD-SW2-WH", pallets: 4 }], dockPreference: "I1", arrivalOffset: -10, failPallet: 2 },
  { daysAgo: 1, hour: 9, supplierCode: "SUP-IMPORT", lines: [{ sku: "CB-RCCB-2P40", pallets: 4 }], dockPreference: "I2", arrivalOffset: 2 },
];

export async function ensureInbound(db: PrismaClient, now = new Date()) {
  if (await db.systemMeta.findUnique({ where: { key: KEY } })) return false;

  for (const user of EXTRA_USERS) await db.user.upsert({ where: { code: user.code }, create: user, update: {} });
  for (const item of EQUIPMENT) await db.equipment.upsert({ where: { code: item.code }, create: item, update: {} });
  const trucks = await db.equipment.findMany({ where: { type: "Reach truck" } });
  for (const truck of trucks) {
    await db.location.upsert({ where: { code: truck.code }, create: { code: truck.code, type: "MOBILE" }, update: {} });
  }

  const userId = async (role: "SHIFT_SUPERVISOR" | "GATE_OFFICER") => (await db.user.findFirstOrThrow({ where: { role }, orderBy: { code: "asc" } })).id;
  const supervisor = await userId("SHIFT_SUPERVISOR");
  const gate = await userId("GATE_OFFICER");
  const ctx = (at: Date, id = supervisor): Ctx => ({ db, userId: id, at, origin: "SEED_SIMULATED" });

  const today = dayStart(now.getTime());
  for (const [i, h] of HISTORY.entries()) {
    const slot = new Date(today - h.daysAgo * DAY + h.hour * HOUR);
    const state = newFlow({ ...h, plate: `51C-${String(21000 + i * 137).slice(0, 3)}.${String(10 + i * 7)}` }, `ASN-${901 + i}`, new Date(slot.getTime() - DAY), slot);
    await runFlow(db, state, "SEED_SIMULATED");
  }

  // Pallets the earlier demonstration data left on the dock now have put-away tasks.
  const staged = await db.inventoryBalance.findMany({
    where: { status: "AWAITING_PUTAWAY", lpnId: { not: null } },
    include: { lpn: true, location: true },
    orderBy: { id: "asc" },
  });
  for (const b of staged) await createPutawayTask(ctx(new Date(now.getTime() - HOUR)), b.lpn!.code, 60);

  for (const hold of await db.qualityHold.findMany({ where: { closedAt: null, supplierId: null } })) {
    const sku = await db.sku.findUnique({ where: { code: hold.skuCode } });
    await db.qualityHold.update({ where: { id: hold.id }, data: { supplierId: sku?.supplierId, defectCategory: hold.defectCategory ?? "Crushed packaging" } });
  }

  // Today: one vehicle at dock I2, one waiting, two still expected. Tomorrow: one more.
  const expect = async (asnNo: string, supplierCode: string, sku: string, pallets: number, slot: Date, dock: string, plate: string) => {
    const supplier = await db.supplier.findUniqueOrThrow({ where: { code: supplierCode } });
    const product = await db.sku.findUniqueOrThrow({ where: { code: sku } });
    await yard.createAsn(ctx(new Date(now.getTime() - DAY), gate), {
      asnNo, poNo: `PO-${asnNo.slice(4)}`, supplierId: supplier.id, expectedAt: slot, vehiclePlate: plate,
      lines: [{ skuId: product.id, lotNo: `L-${asnNo.slice(4)}`, quantity: product.unitsPerPallet * pallets, pallets }],
    });
    await yard.saveAppointment(ctx(new Date(now.getTime() - DAY)), { dockCode: dock, startsAt: slot, asnNo, overrideReason: "Demonstration slot" });
  };
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  await expect("ASN-921", "SUP-DEVICE", "WD-SK3-WH", 6, at(-90), "I2", "51C-482.19");
  await expect("ASN-922", "SUP-IMPORT", "CB-MCB-1P16", 8, at(-30), "I1", "60C-117.52");
  await expect("ASN-923", "SUP-WIRE", "WR-CV25-RD", 4, at(120), "I2", "51D-903.06");
  await expect("ASN-924", "SUP-DEVICE", "WD-SW2-WH", 5, new Date(today + DAY + 9 * HOUR), "I1", "51C-220.74");

  const docked = await yard.recordArrival(ctx(at(-85), gate), { plateNo: "51C-482.19", asnNo: "ASN-921" });
  await yard.confirmCheckIn(ctx(at(-80), gate), docked.id, { sealNo: "SEAL-921", supplierVerified: true });
  await yard.assignDock(ctx(at(-70)), docked.id, "I2");
  await yard.confirmDocking(ctx(at(-65)), docked.id);
  const waiting = await yard.recordArrival(ctx(at(-28), gate), { plateNo: "60C-117.52", asnNo: "ASN-922" });
  await yard.confirmCheckIn(ctx(at(-22), gate), waiting.id, { sealNo: "SEAL-922", supplierVerified: true });

  await db.systemMeta.create({ data: { key: KEY, value: now.toISOString() } });
  return true;
}
