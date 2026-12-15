/** Occupied locations by rack row and by zone, for the warehouse plan. */
import type { PrismaClient } from "../generated/prisma/client";

export async function mapStats(db: PrismaClient) {
  const occupied = await db.location.findMany({
    where: { balances: { some: {} } },
    select: { rackRow: true, zone: { select: { code: true } } },
  });
  const rows: Record<string, number> = {};
  const zones: Record<string, number> = {};
  for (const l of occupied) {
    if (l.rackRow) rows[l.rackRow] = (rows[l.rackRow] ?? 0) + 1;
    if (l.zone) zones[l.zone.code] = (zones[l.zone.code] ?? 0) + 1;
  }
  const [visits, doors, staging, awaitingQc, quarantine, moving] = await Promise.all([
    db.vehicleVisit.findMany({ where: { dockCode: { not: null }, dockReleasedAt: null, status: { notIn: ["GATE_OUT", "REJECTED"] } } }),
    db.location.findMany({ where: { type: "DOCK", blocked: true } }),
    db.location.findMany({ where: { type: "INBOUND_STAGING", balances: { some: {} } }, select: { code: true } }),
    db.inboundPallet.count({ where: { receivedAt: { not: null }, qcStatus: { in: ["PENDING", "IN_PROGRESS"] } } }),
    db.inventoryBalance.count({ where: { location: { type: "QUARANTINE" } } }),
    db.task.count({ where: { type: "PUTAWAY", status: { in: ["ACCEPTED", "IN_PROGRESS", "TRAVELLING", "AWAITING_CONFIRMATION"] } } }),
  ]);
  const [occupiedOut, lanes, picks, refills, cartons, kitting, buffer, trips] = await Promise.all([
    db.location.findMany({ where: { type: "OUTBOUND_STAGING", balances: { some: {} } }, select: { code: true } }),
    db.location.findMany({ where: { type: { in: ["PICK_FACE", "CARTON_LANE"] }, assignedSkuId: { not: null } }, select: { type: true, balances: { select: { quantity: true } } } }),
    db.allocation.findMany({ where: { status: "OPEN", line: { outboundOrder: { releasedAt: { not: null } } } }, select: { method: true } }),
    db.task.count({ where: { type: "REPLENISHMENT", status: { in: ["ACCEPTED", "IN_PROGRESS", "AWAITING_CONFIRMATION", "OPEN", "ASSIGNED"] } } }),
    db.handlingUnit.count({ where: { kind: "CARTON", status: "PICKED" } }),
    db.kitWorkOrder.count({ where: { status: { in: ["RELEASED", "PICKED", "VERIFIED"] } } }),
    db.location.count({ where: { type: "KIT_BUFFER", balances: { some: {} } } }),
    db.shipment.findMany({ where: { dockCode: { not: null }, departedAt: null, waveCode: { not: null } } }),
  ]);
  const outbound = {
    staging: occupiedOut.map((l) => l.code),
    lanesStocked: lanes.filter((l) => l.type === "CARTON_LANE" && l.balances.length).length,
    lanesEmpty: lanes.filter((l) => l.balances.length === 0).length,
    facePicks: picks.filter((p) => p.method === "CARTON").length,
    flowPicks: picks.filter((p) => p.method === "UNIT").length,
    wirePicks: picks.filter((p) => p.method === "COIL").length,
    refills,
    cartons,
    kitting,
    buffer,
  };
  const docks: Record<string, string> = {};
  for (const t of trips) docks[t.dockCode!] = t.stage === "LOADING" ? "Unloading" : ["VERIFIED", "SEALED", "DOCUMENTED"].includes(t.stage) ? "Documentation" : "Docking";
  for (const v of visits) docks[v.dockCode!] = v.pausedAt ? "Delayed" : v.status === "UNLOADING" ? "Unloading" : v.status.startsWith("DOCUMENT") ? "Documentation" : "Docking";
  for (const d of doors) docks[d.code.replace("DOCK-", "")] = d.maintenance ? "Maintenance" : "Blocked";
  return { rows, zones, docks, outbound, staging: staging.map((s) => s.code), awaitingQc, quarantine, moving };
}

export type MapStats = Awaited<ReturnType<typeof mapStats>>;
