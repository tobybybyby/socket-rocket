/** Global search. Results carry an entity type; the palette groups them by it. */
import type { PrismaClient } from "../generated/prisma/client";
import { ROLES, type RoleCode } from "../domain/rbac";

export interface SearchHit {
  kind: string;
  label: string;
  href: string;
  detail?: string;
}

const LIMIT = 6;

/** What a scanner or a person typed. An exact code gives one hit flagged `exact`; otherwise candidates. */
export async function search(db: PrismaClient, q: string): Promise<{ exact: boolean; hits: SearchHit[] }> {
  const term = q.trim().slice(0, 60);
  if (!term) return { exact: false, hits: [] };
  const upper = term.toUpperCase();

  const txId = /^TX-?(\d{1,9})$/.exec(upper);
  if (txId) {
    const found = await db.inventoryTransaction.findUnique({ where: { id: Number(txId[1]) } });
    return { exact: !!found, hits: found ? [{ kind: "Transaction", label: upper, href: `/transactions/${found.id}` }] : [] };
  }

  const like = { contains: term };
  const [lpns, locations, skus, lots, documents, suppliers, users, asns, orders, shipments, vehicles, customers, returns] =
    await Promise.all([
      db.lpn.findMany({ where: { code: like }, take: LIMIT, orderBy: { code: "asc" } }),
      db.location.findMany({ where: { code: like, type: { not: "VIRTUAL" } }, take: LIMIT, orderBy: { code: "asc" } }),
      db.sku.findMany({
        where: { OR: [{ code: like }, { name: like }, { barcode: like }, { subcategory: like }] },
        take: LIMIT,
        orderBy: { code: "asc" },
      }),
      db.lot.findMany({ where: { lotNo: like }, take: LIMIT, orderBy: { lotNo: "asc" } }),
      db.inventoryTransaction.findMany({
        where: { referenceId: like },
        distinct: ["referenceId"],
        select: { referenceId: true, referenceType: true },
        take: LIMIT,
      }),
      db.supplier.findMany({ where: { OR: [{ code: like }, { name: like }] }, take: LIMIT }),
      db.user.findMany({ where: { OR: [{ code: like }, { name: like }] }, take: LIMIT }),
      db.inboundOrder.findMany({ where: { OR: [{ asnNo: like }, { poNo: like }] }, take: LIMIT }),
      db.outboundOrder.findMany({ where: { orderNo: like }, take: LIMIT }),
      db.shipment.findMany({ where: { shipmentNo: like }, take: LIMIT }),
      db.vehicleVisit.findMany({ where: { plateNo: like }, take: LIMIT }),
      db.customer.findMany({ where: { OR: [{ code: like }, { name: like }] }, take: LIMIT }),
      db.returnOrder.findMany({ where: { rmaNo: like }, take: LIMIT }),
    ]);

  // Numbered inbound records: the digits after the prefix are the record id.
  const numbered = /^(APT|PT|QH|EX)-?0*(\d{1,9})$/.exec(upper);
  const recordId = numbered ? Number(numbered[2]) : 0;
  const outboundId = /^(RT|PT|SO)-?0*(\d{1,9})$/.exec(upper);
  const [waves, routes, units, workOrders, pods, replen, pickTask] = await Promise.all([
    db.wave.findMany({ where: { code: like }, take: LIMIT, orderBy: { code: "desc" } }),
    db.deliveryRoute.findMany({ where: { OR: [{ code: like }, { name: like }] }, take: LIMIT }),
    db.handlingUnit.findMany({ where: { code: like }, include: { order: true }, take: LIMIT }),
    db.kitWorkOrder.findMany({ where: { code: like }, take: LIMIT }),
    db.proofOfDelivery.findMany({ where: { orderNo: like }, take: LIMIT }),
    outboundId?.[1] === "RT" ? db.task.findFirst({ where: { id: Number(outboundId[2]), type: "REPLENISHMENT" } }) : null,
    outboundId?.[1] === "PT" ? db.allocation.findUnique({ where: { id: Number(outboundId[2]) }, include: { sku: true, line: { include: { outboundOrder: true } } } }) : null,
  ]);
  const [appointment, task, hold, pallets] = await Promise.all([
    numbered?.[1] === "APT" ? db.dockAppointment.findUnique({ where: { id: recordId } }) : null,
    numbered?.[1] === "PT" ? db.task.findFirst({ where: { id: recordId, type: "PUTAWAY" } }) : null,
    numbered?.[1] === "QH" ? db.qualityHold.findUnique({ where: { id: recordId } }) : null,
    db.inboundPallet.findMany({ where: { OR: [{ code: like }, { lpnCode: like }] }, take: LIMIT, orderBy: { id: "desc" } }),
  ]);

  const [claims, counts, adjustments, devices, maintenance, commands, exception, collections] = await Promise.all([
    db.supplierClaim.findMany({ where: { OR: [{ code: like }, { supplierRef: like }] }, take: LIMIT }),
    db.cycleCount.findMany({ where: { countNo: like }, take: LIMIT, orderBy: { id: "desc" } }),
    db.inventoryAdjustment.findMany({ where: { code: like }, take: LIMIT, orderBy: { id: "desc" } }),
    db.equipment.findMany({ where: { OR: [{ code: like }, { name: like }] }, take: LIMIT }),
    db.maintenanceOrder.findMany({ where: { code: like }, take: LIMIT }),
    db.wcsCommand.findMany({ where: { OR: [{ code: like }, { correlationId: like }] }, take: LIMIT }),
    numbered?.[1] === "EX" ? db.opsException.findUnique({ where: { id: recordId } }) : null,
    db.rtvCollection.findMany({ where: { code: like }, take: LIMIT }),
  ]);

  const categories = (["WIRE", "WIRING_DEVICE", "PROTECTION"] as const)
    .map((f) => ({ f, label: f === "WIRING_DEVICE" ? "Wiring device" : f === "WIRE" ? "Wire" : "Protection" }))
    .filter((c) => c.label.toUpperCase().includes(upper));
  const enc = encodeURIComponent;
  const journey = (code: string) => `/journey?q=${enc(code)}`;

  const hits: SearchHit[] = [
    ...skus.map((s) => ({ kind: "Product", label: s.code, href: `/products/${enc(s.code)}`, detail: s.name })),
    ...categories.map((c) => ({ kind: "Category", label: c.label, href: `/inventory?view=sku&family=${c.f}`, detail: "Stock of this category" })),
    ...lpns.map((l) => ({ kind: "LPN", label: l.code, href: `/lpns/${enc(l.code)}` })),
    ...lots.map((l) => ({ kind: "Lot", label: l.lotNo, href: `/lots/${l.id}` })),
    ...locations.map((l) => ({ kind: "Location", label: l.code, href: `/locations/${enc(l.code)}` })),
    ...documents.filter((d) => !asns.some((a) => a.asnNo === d.referenceId) && d.referenceType !== "PUTAWAY_TASK").map((d) => ({
      kind: d.referenceType === "DEMO_SHIPMENT" ? "Shipment" : "ASN",
      label: d.referenceId!,
      href: journey(d.referenceId!),
      detail: "Simulated document",
    })),
    ...asns.map((a) => ({ kind: "ASN", label: a.asnNo, href: `/inbound/asn/${enc(a.asnNo)}`, detail: a.poNo })),
    ...pallets.map((p) => ({ kind: p.qcCompletedAt ? "Inspection record" : "Receiving record", label: p.code, href: `/inbound/pallet/${enc(p.code)}`, detail: p.lpnCode ?? undefined })),
    ...(appointment ? [{ kind: "Appointment", label: upper, href: "/yard/calendar", detail: appointment.dockCode }] : []),
    ...(task ? [{ kind: "Put-away task", label: upper, href: `/inbound/task/${task.id}`, detail: task.lpnCode ?? undefined }] : []),
    ...(hold ? [{ kind: "Quarantine record", label: upper, href: `/returns/quarantine?hold=${hold.id}`, detail: hold.skuCode }] : []),
    ...orders.map((o) => ({ kind: "Sales order", label: o.orderNo, href: `/orders/${enc(o.orderNo)}` })),
    ...waves.map((w) => ({ kind: "Wave", label: w.code, href: `/picking?day=${w.day}` })),
    ...units.map((u) => ({ kind: u.kind === "CARTON" ? "Carton" : "Handling unit", label: u.code, href: u.order ? `/orders/${enc(u.order.orderNo)}` : "/outbound/staging" })),
    ...workOrders.map((w) => ({ kind: "Kit work order", label: w.code, href: "/packing/kitting" })),
    ...routes.map((r) => ({ kind: "Route", label: r.code, href: `/orders/customers?route=${r.code}`, detail: r.name })),
    ...pods.map((p) => ({ kind: "Proof of delivery", label: `POD ${p.orderNo}`, href: `/orders/${enc(p.orderNo)}` })),
    ...(replen ? [{ kind: "Replenishment task", label: upper, href: `/replenishment/tasks?task=${replen.id}`, detail: replen.skuCode ?? undefined }] : []),
    ...(pickTask?.line ? [{ kind: "Pick task", label: upper, href: `/orders/${enc(pickTask.line.outboundOrder.orderNo)}`, detail: pickTask.sku.code }] : []),
    ...shipments.map((s) => ({ kind: "Shipment", label: s.shipmentNo, href: `/outbound/loading?shipment=${enc(s.shipmentNo)}` })),
    ...vehicles.map((v) => ({ kind: "Vehicle", label: v.plateNo, href: `/yard/visit/${v.id}` })),
    ...returns.map((r) => ({ kind: "Return", label: r.rmaNo, href: `/returns/case/${enc(r.rmaNo)}` })),
    ...claims.map((c) => ({ kind: "Supplier claim", label: c.code, href: `/returns/rma/${enc(c.code)}`, detail: c.supplierRef ?? undefined })),
    ...collections.map((c) => ({ kind: "Vendor collection", label: c.code, href: "/returns/rtv" })),
    ...counts.map((c) => ({ kind: "Cycle count", label: c.countNo, href: `/control/counts/${enc(c.countNo)}` })),
    ...adjustments.map((a) => ({ kind: "Adjustment", label: a.code, href: a.status === "PENDING_APPROVAL" ? "/control/approval" : "/control/history", detail: a.locationCode })),
    ...(exception ? [{ kind: "Exception", label: upper, href: `/exceptions?id=${exception.id}`, detail: exception.entity }] : []),
    ...devices.map((d) => ({ kind: "Equipment", label: d.code, href: `/equipment?device=${enc(d.code)}`, detail: d.name ?? d.type })),
    ...maintenance.map((w) => ({ kind: "Maintenance work order", label: w.code, href: "/equipment/maintenance", detail: w.condition })),
    ...commands.map((c) => ({ kind: "WCS event", label: c.code, href: "/equipment/wcs", detail: `${c.command} ${c.deviceCode}` })),
    ...suppliers.map((s) => ({ kind: "Supplier", label: s.code, href: `/inventory?view=sku&supplier=${enc(s.name)}`, detail: s.name })),
    ...customers.map((c) => ({ kind: "Customer", label: c.code, href: `/orders/list?q=${enc(c.code)}`, detail: c.name })),
    ...users.map((u) => ({
      kind: "Employee",
      label: u.code,
      href: `/transactions?q=${enc(u.name)}`,
      detail: `${u.name} · ${ROLES[u.role as RoleCode]}`,
    })),
  ];

  // A scan of one physical code must open that record and nothing else.
  const exact = hits.filter((h) => h.label.toUpperCase() === upper);
  if (exact.length === 1) return { exact: true, hits: exact };
  return { exact: false, hits };
}
