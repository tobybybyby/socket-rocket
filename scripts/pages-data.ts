/**
 * Builds the synthetic dataset behind the GitHub Pages demo.
 *
 * It never touches the development database: it creates a throwaway SQLite file, applies the real
 * migrations, seeds the demonstration warehouse, runs a demonstration working day, and exports a
 * browser-safe copy as JSON into static-demo/public/data. No credentials, e-mail addresses, attachments
 * or audit text are exported; people appear only by their synthetic code, name and role.
 */
import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "../src/server/db";
import { seedDemo } from "../src/server/demo-seed";
import { ensureControl } from "../src/server/control/setup";
import { ensureInbound } from "../src/server/inbound/seed";
import { ensureOutbound } from "../src/server/outbound/seed";
import { prepareDay } from "../src/server/outbound/scenarios";
import { verifyLedger } from "../src/server/ledger";
import { employees as analyticsEmployees } from "../src/server/analytics/facts";
import { DEMO_PROFILES } from "../src/domain/control";
import { follow, locationDetail, replay } from "../src/server/twin/records";
import { twinSnapshot } from "../src/server/twin/snapshot";
import { spatialValidation } from "../src/server/twin/validation";

const out = join("static-demo", "public", "data");
const dir = mkdtempSync(join(tmpdir(), "socket-rocket-pages-"));
const file = join(dir, "demo.db");

try {
  const sqlite = new Database(file);
  for (const name of readdirSync("prisma/migrations").sort()) {
    if (statSync(join("prisma/migrations", name)).isDirectory()) sqlite.exec(readFileSync(join("prisma/migrations", name, "migration.sql"), "utf8"));
  }
  sqlite.pragma("journal_mode = WAL");
  sqlite.close();

  const db = createClient(`file:${file}`);
  await seedDemo(db);
  await ensureInbound(db);
  await ensureOutbound(db);
  await ensureControl(db);
  // A fixed day keeps the dataset reproducible from one build to the next.
  const profile = DEMO_PROFILES[(process.env.PAGES_DATA_PROFILE ?? "STANDARD") as keyof typeof DEMO_PROFILES];
  const day = await prepareDay(db, new Date(process.env.PAGES_DATA_DAY ?? "2026-12-14T03:00:00Z"), profile.orders, profile.lines);
  const ledger = await verifyLedger(db);
  if (ledger.mismatches.length) throw new Error(`The synthetic ledger does not reconcile (${ledger.mismatches.length} mismatches).`);

  const viewer = { role: "WAREHOUSE_MANAGER" as const };
  const now = day.clock;
  const label = "Synthetic demonstration dataset";
  mkdirSync(out, { recursive: true });
  const write = (name: string, value: unknown) => writeFileSync(join(out, name), JSON.stringify(value));

  // The twin.
  const snapshot = await twinSnapshot(db, { now, viewer, mode: "demo", modeLabel: label, engine: null });
  write("twin.json", { snapshot, info: { engine: null, label, playable: false, last: null, finished: false } });
  const codes = (await db.location.findMany({ select: { code: true }, orderBy: { code: "asc" } })).map((l) => l.code);
  const details: Record<string, unknown> = {};
  for (const code of codes) {
    const detail = await locationDetail(db, code, viewer, now);
    if (detail && (detail.stock.length || detail.tasks.length || detail.blocked || detail.exceptions.length)) details[code] = detail;
  }
  write("twin-detail.json", details);
  const queries = new Set<string>();
  for (const s of await db.sku.findMany({ select: { code: true } })) queries.add(s.code);
  for (const l of await db.lpn.findMany({ select: { code: true }, take: 150 })) queries.add(l.code);
  for (const o of await db.outboundOrder.findMany({ select: { orderNo: true }, take: 60 })) queries.add(o.orderNo);
  for (const i of await db.inboundOrder.findMany({ select: { asnNo: true } })) queries.add(i.asnNo);
  const follows: Record<string, unknown> = {};
  for (const q of queries) {
    const found = await follow(db, q, viewer, now);
    if (found) follows[q.toLowerCase()] = found;
  }
  write("twin-follow.json", follows);
  const start = new Date(now.getTime() - 14 * 3_600_000);
  write("twin-replay.json", await replay(db, start, now));
  write("twin-validation.json", await spatialValidation(db));

  // Tables for the module screens.
  const tables = {
    meta: { label, generatedAt: new Date().toISOString(), clock: now.toISOString(), day: day.day, orders: day.orders, lines: day.lines, seedLedger: { transactions: ledger.transactions, balances: ledger.balances } },
    skus: (await db.sku.findMany({ include: { supplier: { select: { name: true } } }, orderBy: { code: "asc" } })).map((s) => ({
      code: s.code, name: s.name, brand: s.brand, family: s.family, subcategory: s.subcategory, uom: s.baseUom, perCarton: s.unitsPerCarton, perPallet: s.unitsPerPallet,
      weightKg: s.unitWeightKg, valueClass: s.valueClass, velocityClass: s.velocityClass, pickType: s.pickType, minQty: s.minQty, maxQty: s.maxQty, reorder: s.reorderPointQty, supplier: s.supplier?.name ?? null,
    })),
    locations: (await db.location.findMany({ include: { zone: { select: { code: true, name: true } } }, orderBy: { code: "asc" } })).map((l) => ({
      code: l.code, type: l.type, zone: l.zone?.code ?? null, zoneName: l.zone?.name ?? null, row: l.rackRow, bay: l.bay, level: l.level, blocked: l.blocked, blockReason: l.blockReason, maxWeightKg: l.maxWeightKg,
    })),
    balances: (await db.inventoryBalance.findMany({ where: { quantity: { not: 0 } }, include: { sku: { select: { code: true, name: true, family: true } }, location: { select: { code: true, type: true } }, lot: { select: { lotNo: true, receivedAt: true } }, lpn: { select: { code: true } } }, orderBy: { id: "asc" } })).map((b) => ({
      sku: b.sku.code, name: b.sku.name, family: b.sku.family, location: b.location.code, locationType: b.location.type, lpn: b.lpn?.code ?? null, lot: b.lot?.lotNo ?? null, receivedAt: b.lot?.receivedAt ?? null, status: b.status, quantity: b.quantity,
    })),
    lpns: (await db.lpn.findMany({ orderBy: { code: "asc" }, take: 3000 })).map((l) => ({ code: l.code, type: l.type, createdAt: l.createdAt })),
    transactions: (await db.inventoryTransaction.findMany({ orderBy: { id: "desc" }, take: 3000, include: { sku: { select: { code: true } }, fromLocation: { select: { code: true } }, toLocation: { select: { code: true } }, lpn: { select: { code: true } } } })).map((t) => ({
      id: t.id, type: t.type, at: t.occurredAt, sku: t.sku.code, from: t.fromLocation.code, to: t.toLocation.code, lpn: t.lpn?.code ?? null, quantity: t.quantity, uom: t.uom,
    })),
    customers: (await db.customer.findMany({ orderBy: { code: "asc" } })).map((c) => ({ code: c.code, name: c.name, route: c.route, area: c.deliveryArea, priority: c.priority })),
    suppliers: (await db.supplier.findMany({ orderBy: { code: "asc" } })).map((s) => ({ code: s.code, name: s.name, imported: s.imported, leadTimeDays: s.leadTimeDays })),
    orders: (await db.outboundOrder.findMany({ orderBy: { orderNo: "asc" }, include: { customer: { select: { code: true, name: true } }, wave: { select: { code: true } }, shipment: { select: { shipmentNo: true } }, lines: { include: { sku: { select: { code: true, name: true } } } } } })).map((o) => ({
      orderNo: o.orderNo, customer: o.customer.name, customerCode: o.customer.code, stage: o.stage, status: o.status, priority: o.priority, route: o.routeCode, wave: o.wave?.code ?? null, shipment: o.shipment?.shipmentNo ?? null,
      orderedAt: o.orderedAt, dueAt: o.dueAt, pickedAt: o.pickedAt, packedAt: o.packedAt, stagedAt: o.stagedAt, loadedAt: o.loadedAt, dispatchedAt: o.dispatchedAt, deliveredAt: o.deliveredAt,
      lines: o.lines.map((l) => ({ sku: l.sku.code, name: l.sku.name, ordered: l.orderedQty, allocated: l.allocatedQty, picked: l.pickedQty, packed: l.packedQty, shipped: l.shippedQty, short: l.shortQty })),
    })),
    waves: (await db.wave.findMany({ orderBy: { code: "asc" } })).map((w) => ({ code: w.code, stage: w.stage, status: w.status, releasedAt: w.releasedAt, pickStartAt: w.pickStartAt, loadStartAt: w.loadStartAt, departBy: w.departBy })),
    shipments: (await db.shipment.findMany({ orderBy: { shipmentNo: "asc" }, include: { carrier: { select: { name: true } }, orders: { select: { orderNo: true } } } })).map((s) => ({
      shipmentNo: s.shipmentNo, carrier: s.carrier?.name ?? null, stage: s.stage, status: s.status, wave: s.waveCode, route: s.routeCode, plate: s.plateNo, dock: s.dockCode, plannedDepartureAt: s.plannedDepartureAt, departedAt: s.departedAt, loadWeightKg: s.loadWeightKg, maxWeightKg: s.maxWeightKg, orders: s.orders.length,
    })),
    visits: (await db.vehicleVisit.findMany({ orderBy: { id: "asc" }, include: { carrier: { select: { name: true } }, inboundOrder: { select: { asnNo: true } } } })).map((v) => ({
      plate: v.plateNo, carrier: v.carrier?.name ?? null, status: v.status, dock: v.dockCode, asn: v.inboundOrder?.asnNo ?? null, gateInAt: v.gateInAt, dockedAt: v.dockedAt, unloadStartedAt: v.unloadStartedAt, unloadEndedAt: v.unloadEndedAt, departedAt: v.departedAt, crew: v.crew, priority: v.priority, delayReason: v.delayReason,
    })),
    appointments: (await db.dockAppointment.findMany({ orderBy: { startsAt: "asc" } })).map((a) => ({ dock: a.dockCode, startsAt: a.startsAt, endsAt: a.endsAt, status: a.status, pallets: a.expectedPallets })),
    inbound: (await db.inboundOrder.findMany({ orderBy: { asnNo: "asc" }, include: { supplier: { select: { name: true } }, lines: { select: { id: true } } } })).map((i) => ({ asn: i.asnNo, po: i.poNo, supplier: i.supplier.name, status: i.status, expectedAt: i.expectedAt, plate: i.vehiclePlate, lines: i.lines.length })),
    pallets: (await db.inboundPallet.findMany({ orderBy: { id: "asc" }, take: 1500 })).map((p) => ({ code: p.code, staging: p.stagingCode, planned: p.plannedQty, received: p.receivedQty, accepted: p.acceptedQty, held: p.heldQty, qc: p.qcStatus, defect: p.defectCategory, receivedAt: p.receivedAt, availableAt: p.availableAt })),
    holds: (await db.qualityHold.findMany({ orderBy: { id: "asc" } })).map((h) => ({ lpn: h.lpnCode, sku: h.skuCode, quantity: h.quantity, reason: h.reason, status: h.status, disposition: h.disposition, openedAt: h.openedAt, closedAt: h.closedAt })),
    returns: (await db.returnOrder.findMany({ orderBy: { id: "asc" }, include: { customer: { select: { name: true } } } })).map((r) => ({ rma: r.rmaNo, customer: r.customer?.name ?? null, type: r.returnType, stage: r.stage, status: r.status, reason: r.reason, createdAt: r.createdAt, resolution: r.resolution })),
    equipment: (await db.equipment.findMany({ orderBy: { code: "asc" } })).map((e) => ({ code: e.code, name: e.name, type: e.type, status: e.status, zone: e.zone, batteryPct: e.batteryPct, nextMaintenanceAt: e.nextMaintenanceAt, simulated: e.simulated })),
    tasks: (await db.task.findMany({ orderBy: { id: "desc" }, take: 2500, include: { assignee: { select: { code: true, name: true } } } })).map((t) => ({
      id: t.id, type: t.type, status: t.status, priority: t.priority, assignee: t.assignee?.name ?? null, sku: t.skuCode, quantity: t.quantity, from: t.fromCode, to: t.toCode, equipment: t.equipmentCode, createdAt: t.createdAt, startedAt: t.startedAt, completedAt: t.completedAt,
    })),
    exceptions: (await db.opsException.findMany({ orderBy: { id: "desc" }, take: 500 })).map((e) => ({ id: e.id, kind: e.kind, severity: e.severity, status: e.status, module: e.sourceModule, department: e.department, detail: e.detail, sku: e.skuCode, location: e.locationCode, openedAt: e.openedAt, resolvedAt: e.resolvedAt })),
    employees: (await db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } })).map((u) => ({ code: u.code, name: u.name, role: u.role, onBreak: u.onBreak })),
    shifts: (await db.scheduleBlock.findMany({ orderBy: { startTime: "asc" } })).map((b) => ({ code: b.code, label: b.label, start: b.startTime, end: b.endTime, kind: b.kind })),
  };
  write("tables.json", tables);
  // The people behind the synthetic analytics history (roster of 18, as in a Q4 day).
  write("employees.json", await analyticsEmployees(db, "Q4"));
  await db.$disconnect();

  const sizes = readdirSync(out).map((f) => `${f} ${(statSync(join(out, f)).size / 1024).toFixed(0)} KB`);
  console.log(`Synthetic demo data written to ${out}: ${sizes.join(", ")}`);
  console.log(`Ledger check: ${ledger.transactions} transactions, ${ledger.balances} balances, ${ledger.mismatches.length} mismatches.`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold the file a moment; the temp folder is harmless. */ }
}
