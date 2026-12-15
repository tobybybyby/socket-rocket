/** Read models for the control screens. Figures are computed from records; nothing is stored here. */
import { inFleet } from "../../config/fleet";
import { DEFECT_SOURCES, equipmentMetrics, holdAge, RETURN_DONE, RETURN_STAGES, RTV, UNAVAILABLE, variance, type ReturnStage } from "../../domain/control";
import type { PrismaClient } from "../../generated/prisma/client";
import { claimValue } from "./claims";
import { accuracy } from "./counting";
import { rtvArea } from "./rtv";
import { parameter } from "./core";

export async function skuMap(db: PrismaClient) {
  return new Map((await db.sku.findMany()).map((s) => [s.id, s]));
}

/** Quantities in the units asked for: pieces, coils, cartons and pallet equivalents, never added across units. */
export function unitTotals(rows: { skuId: number; quantity: number }[], skus: Awaited<ReturnType<typeof skuMap>>) {
  let pieces = 0;
  let coils = 0;
  let cartons = 0;
  let pallets = 0;
  for (const r of rows) {
    const s = skus.get(r.skuId);
    if (!s) continue;
    if (s.baseUom === "coil") coils += r.quantity;
    else pieces += r.quantity;
    cartons += r.quantity / s.unitsPerCarton;
    pallets += r.quantity / s.unitsPerPallet;
  }
  return { pieces, coils, cartons: Math.ceil(cartons), pallets };
}

export const unitText = (t: ReturnType<typeof unitTotals>) =>
  [t.pieces ? `${t.pieces.toLocaleString("en-US")} pc` : "", t.coils ? `${t.coils.toLocaleString("en-US")} coils` : ""].filter(Boolean).join(" · ") || "No units";

const PIPELINE: { label: string; stages: ReturnStage[]; department: string }[] = [
  { label: "Initiated", stages: ["REQUESTED", "PENDING_APPROVAL", "APPROVED"], department: "Customer service" },
  { label: "Awaiting arrival", stages: ["AWAITING_COLLECTION", "IN_TRANSIT", "AT_GATE"], department: "Dispatch" },
  { label: "Received at I3", stages: ["RECEIVED", "AWAITING_INSPECTION"], department: "Inbound" },
  { label: "Inspection", stages: ["INSPECTING"], department: "Quality control" },
  { label: "Disposition", stages: ["DISPOSITION"], department: "Quality control" },
  { label: "Restock, rework, RTV or disposal", stages: ["AWAITING_RESOLUTION", "PARTIALLY_RESOLVED"], department: "Operations" },
  { label: "Closed", stages: ["CLOSED"], department: "Customer service" },
];

export async function returnsOverview(db: PrismaClient, now: Date) {
  const [returns, holds, skus, claims, exceptions, area, attachments] = await Promise.all([
    db.returnOrder.findMany({ include: { lines: true, customer: true }, orderBy: { createdAt: "desc" } }),
    db.qualityHold.findMany(),
    skuMap(db),
    db.supplierClaim.findMany({ include: { lines: true, settlements: true } }),
    db.opsException.findMany({ where: { resolvedAt: null } }),
    rtvArea(db, now),
    db.attachment.count({ where: { entityType: "Return" } }),
  ]);
  const open = returns.filter((r) => !RETURN_DONE.includes(r.stage));
  const units = (rs: typeof returns, field: "requestedQty" | "approvedQty" | "receivedQty") =>
    unitTotals(rs.flatMap((r) => r.lines.map((l) => ({ skuId: l.skuId, quantity: l[field] || l.requestedQty }))), skus);
  const openHolds = holds.filter((h) => !h.closedAt && h.skuId);
  const held = openHolds.map((h) => ({ skuId: h.skuId!, quantity: h.quantity }));
  const value = (rows: { skuId: number; quantity: number }[]) => rows.reduce((n, r) => n + r.quantity * (skus.get(r.skuId)?.unitCostVnd ?? 0), 0);
  const overdue = open.filter((r) => (r.expectedAt && r.expectedAt < now && !r.receivedAt) || (now.getTime() - r.createdAt.getTime() > 7 * 86_400_000));
  const pipeline = PIPELINE.map((p) => {
    const cases = returns.filter((r) => p.stages.includes(r.stage as ReturnStage));
    const active = p.label === "Closed" ? [] : cases;
    const lines = cases.flatMap((r) => r.lines.map((l) => l.id));
    const oldest = active.length ? Math.min(...active.map((r) => (r.receivedAt ?? r.createdAt).getTime())) : null;
    const done = p.label === "Closed" ? cases.filter((r) => r.closedAt) : [];
    return {
      label: p.label, stages: p.stages, department: p.department, cases: cases.length,
      units: unitText(units(cases, "requestedQty")),
      handlingUnits: holds.filter((h) => h.returnLineId && lines.includes(h.returnLineId) && !h.closedAt).length,
      waiting: active.length,
      averageHours: done.length ? done.reduce((n, r) => n + (r.closedAt!.getTime() - r.createdAt.getTime()), 0) / done.length / 3_600_000 : null,
      oldestHours: oldest ? (now.getTime() - oldest) / 3_600_000 : null,
      exceptions: exceptions.filter((e) => cases.some((r) => e.entity === r.rmaNo)).length,
    };
  });
  const bySource = Object.entries(DEFECT_SOURCES).map(([key, label]) => {
    const rows = holds.filter((h) => h.defectSource === key && h.skuId).map((h) => ({ skuId: h.skuId!, quantity: h.quantity }));
    return { key, label, holds: holds.filter((h) => h.defectSource === key).length, units: unitText(unitTotals(rows, skus)), valueVnd: value(rows) };
  });
  const reasons = new Map<string, number>();
  for (const r of returns) reasons.set(r.returnType, (reasons.get(r.returnType) ?? 0) + 1);
  const trend = Array.from({ length: 8 }, (_, i) => {
    const from = now.getTime() - (7 - i + 1) * 7 * 86_400_000;
    return returns.filter((r) => r.createdAt.getTime() > from && r.createdAt.getTime() <= from + 7 * 86_400_000).length;
  });
  const ages = [["Under 1 day", 0, 24], ["1–3 days", 24, 72], ["3–7 days", 72, 168], ["Over 7 days", 168, Infinity]] as const;
  const ageing = ages.map(([label, lo, hi]) => ({ label, cases: open.filter((r) => { const h = (now.getTime() - r.createdAt.getTime()) / 3_600_000; return h >= lo && h < hi; }).length }));
  const settled = claims.reduce((n, c) => n + c.settlements.reduce((m, s) => m + s.amountVnd, 0), 0);
  const approved = claims.reduce((n, c) => n + claimValue(c.lines).approved, 0);
  const severity = ["critical", "high", "warning"].map((s) => ({ severity: s, count: exceptions.filter((e) => e.severity === s && ["Returns", "Quarantine", "RTV"].includes(e.sourceModule ?? "")).length }));
  return {
    returns, open, pipeline, bySource, reasons, trend, ageing, severity, area, attachments,
    openUnits: unitText(units(open, "requestedQty")),
    awaitingReceipt: open.filter((r) => r.approvedAt && !r.receivedAt).length,
    awaitingInspection: openHolds.filter((h) => ["OPEN", "INVESTIGATING", "INSPECTING", "ESCALATED", "PENDING_ASSESSMENT"].includes(h.status)).length,
    quarantine: unitTotals(held, skus),
    defectiveValueVnd: value(openHolds.filter((h) => h.condition === "DAMAGED").map((h) => ({ skuId: h.skuId!, quantity: h.quantity }))),
    overdueReturns: overdue,
    openClaims: claims.filter((c) => !["CLOSED", "RESOLVED"].includes(c.status)),
    supplierValueVnd: claims.reduce((n, c) => n + claimValue(c.lines).claimed, 0),
    recoveredVnd: settled,
    approvedVnd: approved,
  };
}

export async function quarantineBoard(db: PrismaClient, now: Date) {
  const [holds, skus, suppliers, users, area, positions, target, balances] = await Promise.all([
    db.qualityHold.findMany({ where: { closedAt: null }, orderBy: { openedAt: "asc" } }),
    skuMap(db),
    db.supplier.findMany(),
    db.user.findMany(),
    parameter(db, "quarantineAreaM2", 20),
    parameter(db, "quarantinePositions", 6),
    parameter(db, "quarantineTargetHours", 24),
    db.inventoryBalance.findMany({ where: { status: "HOLD" }, include: { location: true, lpn: true } }),
  ]);
  const rows = holds.map((h) => {
    const sku = [...skus.values()].find((s) => s.code === h.skuCode)!;
    const balance = balances.find((b) => b.lpn?.code === h.lpnCode && b.skuId === sku.id);
    return {
      hold: h, sku, location: balance?.location.code ?? "–", inArea: balance?.location.code === "QUAR-01",
      supplier: suppliers.find((s) => s.id === h.supplierId), person: users.find((u) => u.id === (h.responsibleId ?? h.inspectorId)),
      ...holdAge(h.openedAt, now, [12, 20, target]),
      pallets: h.quantity / sku.unitsPerPallet,
    };
  });
  const here = rows.filter((r) => r.inArea);
  return {
    rows, areaM2: area, positions, target,
    /** One handling unit takes one position; several small units may share one in reality. */
    occupied: here.length,
    footprintM2: here.reduce((n, r) => n + Math.min(1, Math.max(r.pallets, 0.1)) * 1.2, 0),
    overdue: rows.filter((r) => r.band === "OVERDUE").length,
  };
}

/** Availability and utilisation over a period, from recorded downtime and task times. */
export async function equipmentView(db: PrismaClient, now: Date, days = 7) {
  const from = new Date(now.getTime() - days * 86_400_000);
  const [equipment, downtime, tasks, users, orders, exceptions] = await Promise.all([
    db.equipment.findMany({ where: inFleet, orderBy: [{ type: "asc" }, { code: "asc" }] }),
    db.equipmentDowntime.findMany({ orderBy: { startedAt: "desc" } }),
    db.task.findMany({ where: { equipmentCode: { not: null } }, orderBy: { createdAt: "desc" }, take: 500, include: { assignee: true } }),
    db.user.findMany(),
    db.maintenanceOrder.findMany({ orderBy: { createdAt: "desc" } }),
    db.opsException.findMany({ where: { resolvedAt: null } }),
  ]);
  const scheduled = days * 8;
  const rows = equipment.map((raw) => {
    // The earlier seed marked controller-driven devices "Simulated"; they are in service.
    const e = raw.status === "Simulated" ? { ...raw, status: "Available" } : raw;
    const own = tasks.filter((t) => t.equipmentCode === e.code);
    const active = own.find((t) => !["DONE", "CANCELLED"].includes(t.status)) ?? null;
    const operating = own.filter((t) => t.startedAt && t.completedAt && t.completedAt > from).reduce((n, t) => n + (t.completedAt!.getTime() - t.startedAt!.getTime()), 0) / 3_600_000;
    const spans = downtime.filter((d) => d.equipmentId === e.id);
    return {
      e, active, operating, spans, history: own, orders: orders.filter((o) => o.equipmentId === e.id),
      user: users.find((u) => u.id === e.assignedUserId) ?? active?.assignee ?? null,
      metrics: equipmentMetrics({ from, to: now, scheduledHours: scheduled, operatingHours: operating, spans }),
      exceptions: exceptions.filter((x) => x.entity === e.code),
      unavailable: UNAVAILABLE.includes(e.status),
    };
  });
  return { rows, from, scheduled, downtime, orders, users };
}

export async function analytics(db: PrismaClient, from: Date, to: Date) {
  const within = { gte: from, lte: to };
  const [pods, returns, holds, claims, counts, exceptions, area, gear] = await Promise.all([
    db.proofOfDelivery.findMany({ where: { confirmedAt: within } }),
    db.returnOrder.findMany({ where: { createdAt: within }, include: { lines: true } }),
    db.qualityHold.findMany({ where: { openedAt: within } }),
    db.supplierClaim.findMany({ where: { createdAt: within }, include: { lines: true, settlements: true } }),
    accuracy(db),
    db.opsException.findMany({ where: { openedAt: within } }),
    rtvArea(db, to),
    equipmentView(db, to, Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000))),
  ]);
  const ratio = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const delivered = pods.reduce((n, p) => n + p.deliveredQty, 0);
  const cohort = new Set(pods.map((p) => p.orderNo));
  const later = returns.filter((r) => r.orderNo && cohort.has(r.orderNo) && !["REJECTED", "CANCELLED"].includes(r.stage)).flatMap((r) => r.lines.filter((l) => !l.rejected));
  const inbound = (await db.inboundPallet.findMany({ where: { qcCompletedAt: within }, select: { inspectedQty: true } })).reduce((n, p) => n + (p.inspectedQty ?? 0), 0);
  const inboundDefect = holds.filter((h) => h.defectSource === "SUPPLIER_INBOUND" || (h.origin === "INBOUND_QC" && h.condition === "DAMAGED")).reduce((n, h) => n + h.quantity, 0);
  const moved = (await db.inventoryTransaction.aggregate({ where: { type: "PICK", occurredAt: within }, _sum: { quantity: true } }))._sum.quantity ?? 0;
  const damaged = holds.filter((h) => ["WAREHOUSE", "PICKING", "PACKING", "INBOUND_HANDLING"].includes(h.defectSource) || (h.origin === "PICKING" && h.condition === "DAMAGED")).reduce((n, h) => n + h.quantity, 0);
  const decided = holds.filter((h) => h.closedAt);
  const restored = decided.filter((h) => h.status === "RELEASED").reduce((n, h) => n + h.quantity, 0);
  const final = decided.reduce((n, h) => n + h.quantity, 0);
  const metrics = equipmentTotals(gear.rows);
  const closedReturns = returns.filter((r) => r.closedAt && r.stage === "CLOSED");
  const turned = claims.filter((c) => c.closedAt && c.submittedAt);
  return [
    { key: "returnRate", label: "Return rate", value: ratio(later.reduce((n, l) => n + l.receivedQty, 0), delivered), unit: "%", sample: `${delivered} units delivered in ${pods.length} deliveries`, method: "Units received back after acceptance from orders delivered in the period, divided by units delivered to those orders. Refusals at the door are not counted here.", source: "Proof of delivery, return lines", href: "/returns/list" },
    { key: "rejection", label: "Rejection rate at delivery", value: ratio(pods.reduce((n, p) => n + p.rejectedQty, 0), delivered), unit: "%", sample: `${delivered} units delivered`, method: "Units refused at delivery divided by units delivered.", source: "Proof of delivery", href: "/returns/list" },
    { key: "supplierDefect", label: "Supplier defect rate", value: ratio(inboundDefect, inbound), unit: "%", sample: `${inbound} units inspected inbound`, method: "Inbound units held as damaged or attributed to the supplier, divided by units inspected on receipt. Unit counts mix no coils with pieces only when both sides share the delivery mix.", source: "Quality holds, inbound pallets", href: "/returns/quarantine" },
    { key: "damage", label: "Warehouse damage rate", value: ratio(damaged, moved), unit: "%", sample: `${moved} units picked`, method: "Units held for damage inside the warehouse divided by units picked in the period.", source: "Quality holds, pick transactions", href: "/returns/quarantine" },
    { key: "recovery", label: "Recovery rate", value: ratio(restored, final), unit: "%", sample: `${final} units with a final disposition`, method: "Units released back to sellable divided by held units that reached a final disposition.", source: "Quality holds", href: "/returns/history" },
    { key: "resolution", label: "Average return resolution", value: mean(closedReturns.map((r) => (r.closedAt!.getTime() - r.createdAt.getTime()) / 3_600_000)), unit: "h", sample: `${closedReturns.length} closed returns`, method: "Time from request to closure.", source: "Return orders", href: "/returns/history" },
    { key: "dwell", label: "Quarantine dwell", value: mean(holds.map((h) => ((h.closedAt ?? to).getTime() - h.openedAt.getTime()) / 3_600_000)), unit: "h", sample: `${holds.length} holds`, method: "Time from hold to closure, or to the end of the period for open holds.", source: "Quality holds", href: "/returns/quarantine" },
    { key: "overdue", label: "Holds over 24 hours", value: ratio(holds.filter((h) => ((h.closedAt ?? to).getTime() - h.openedAt.getTime()) > 86_400_000).length, holds.length), unit: "%", sample: `${holds.length} holds`, method: "Holds that stayed longer than the 24-hour target divided by all holds opened in the period.", source: "Quality holds", href: "/returns/quarantine" },
    { key: "rtv", label: "Vendor-return area used", value: area.utilisationPct, unit: "%", sample: `${area.usedM2.toFixed(1)} of ${area.areaM2} m² now`, method: `Pallet equivalents in the cell × 2.4 m² divided by ${RTV.areaM2} m². A snapshot, estimated from quantities.`, source: "Vendor-return register", href: "/returns/rtv" },
    { key: "turnaround", label: "Claim turnaround", value: mean(turned.map((c) => (c.closedAt!.getTime() - c.submittedAt!.getTime()) / 86_400_000)), unit: "days", sample: `${turned.length} closed claims`, method: "Time from submission to closure.", source: "Supplier claims", href: "/returns/rma" },
    { key: "financial", label: "Financial recovery", value: ratio(claims.reduce((n, c) => n + c.settlements.reduce((m, s) => m + s.amountVnd, 0), 0), claims.reduce((n, c) => n + claimValue(c.lines).claimed, 0)), unit: "%", sample: `${claims.length} claims`, method: "Value of recorded credit notes and replacements divided by the value claimed (unit cost).", source: "Supplier claims", href: "/returns/rma" },
    { key: "ira", label: "Inventory record accuracy", value: counts.pct, unit: "%", sample: `${counts.lines} counted lines, all time`, method: "Count lines whose first blind count matched the book, divided by lines counted.", source: "Cycle counts", href: "/control" },
    { key: "variance", label: "Count variance value", value: counts.lines ? counts.grossValueVnd : null, unit: "₫", sample: `${counts.lines} counted lines; net ${counts.netValueVnd.toLocaleString("en-US")} ₫`, method: "Sum of absolute differences valued at unit cost.", source: "Cycle counts", href: "/control/variance" },
    { key: "exceptions", label: "Exception resolution time", value: mean(exceptions.filter((e) => e.resolvedAt).map((e) => (e.resolvedAt!.getTime() - e.openedAt.getTime()) / 3_600_000)), unit: "h", sample: `${exceptions.filter((e) => e.resolvedAt).length} resolved of ${exceptions.length}`, method: "Time from detection to resolution.", source: "Exception register", href: "/exceptions" },
    { key: "availability", label: "Equipment availability", value: metrics.availabilityPct, unit: "%", sample: `${gear.rows.length} units, ${gear.scheduled} h each`, method: "Scheduled time (8 h a day) less downtime, divided by scheduled time.", source: "Downtime records", href: "/equipment/downtime" },
    { key: "utilisation", label: "Equipment utilisation", value: metrics.utilisationPct, unit: "%", sample: "Units with recorded task times only", method: "Time on tasks divided by available time. Unavailable where no task times exist.", source: "Tasks with equipment", href: "/equipment" },
    { key: "downtime", label: "Equipment downtime", value: metrics.downtimeHours, unit: "h", sample: "All units", method: "Failure, planned and charging time.", source: "Downtime records", href: "/equipment/downtime" },
  ];
}

export function equipmentTotals(rows: Awaited<ReturnType<typeof equipmentView>>["rows"]) {
  const mean = (xs: (number | null)[]) => {
    const known = xs.filter((x): x is number => x !== null);
    return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
  };
  return {
    availabilityPct: mean(rows.map((r) => r.metrics.availabilityPct)),
    utilisationPct: mean(rows.map((r) => r.metrics.utilisationPct)),
    downtimeHours: rows.reduce((n, r) => n + r.metrics.downtimeHours, 0),
  };
}

export async function countRows(db: PrismaClient) {
  const [counts, users] = await Promise.all([
    db.cycleCount.findMany({ include: { lines: { include: { sku: true } } }, orderBy: [{ createdAt: "desc" }] }),
    db.user.findMany(),
  ]);
  return counts.map((c) => {
    const off = c.lines.filter((l) => l.result && l.result !== "MATCH");
    return {
      count: c, assignee: users.find((u) => u.id === c.assigneeId) ?? null,
      counted: c.lines.filter((l) => l.countedQty !== null).length,
      off: off.length,
      valueVnd: off.reduce((n, l) => n + (variance(l.systemQty + l.movedQty, l.countedQty!, l.sku.unitCostVnd).valueVnd ?? 0), 0),
    };
  });
}

export const stageName = (stage: string) => RETURN_STAGES[stage as ReturnStage] ?? stage;
