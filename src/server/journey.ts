/**
 * Product Journey: what actually happened to a SKU, lot, licence plate or document.
 * Only ledger entries and records that exist are shown; nothing is filled in for stages that never ran.
 */
import type { PrismaClient } from "../generated/prisma/client";
import { TRANSACTION_INCLUDE, type TransactionRow } from "./queries";

export const JOURNEY_LIMIT = 150;

export interface Journey {
  kind: "LPN" | "Lot" | "SKU" | "Document";
  code: string;
  sku: { code: string; name: string } | null;
  /** Oldest first. */
  events: (TransactionRow & { sincePreviousMin: number | null })[];
  total: number;
  lpns: { code: string; createdAt: Date }[];
  lots: { id: number; lotNo: string }[];
  totals: { received: number; dispatched: number; onHand: number; looseUnits: number; uom: string } | null;
  documents: string[];
  /** Customer orders that reserved or took goods of these lots. */
  outbound: { orderNo: string; customer: string; quantity: number; allocatedAt: Date; dispatchedAt: Date | null; deliveredAt: Date | null; shipmentNo: string | null; recipient: string | null }[];
}

export async function journey(db: PrismaClient, q: string): Promise<Journey | null> {
  const term = q.trim().toUpperCase();
  if (!term) return null;
  const tx = /^TX-?(\d{1,9})$/.exec(term);

  const [lpn, lot, sku, documentTx] = await Promise.all([
    db.lpn.findUnique({ where: { code: term } }),
    db.lot.findFirst({ where: { lotNo: term } }),
    db.sku.findUnique({ where: { code: term } }),
    db.inventoryTransaction.findFirst({ where: tx ? { id: Number(tx[1]) } : { referenceId: term } }),
  ]);

  let kind: Journey["kind"];
  let where;
  if (lpn) {
    kind = "LPN";
    where = { OR: [{ lpnId: lpn.id }, { toLpnId: lpn.id }] };
  } else if (lot) {
    kind = "Lot";
    where = { lotId: lot.id };
  } else if (sku) {
    kind = "SKU";
    where = { skuId: sku.id };
  } else if (documentTx) {
    // Follow the goods on the document both ways: where they came from and where they went.
    kind = "Document";
    const lines = await db.inventoryTransaction.findMany({
      where: tx ? { id: documentTx.id } : { referenceId: term },
      select: { lotId: true },
    });
    where = { lotId: { in: lines.map((l) => l.lotId) } };
  } else {
    // An order or shipment that is reserved but not yet picked has no movement of its own.
    const reserved = await db.allocation.findMany({ where: { line: { outboundOrder: { OR: [{ orderNo: term }, { shipment: { shipmentNo: term } }] } } }, select: { lotId: true } });
    if (!reserved.length) return null;
    kind = "Document";
    where = { lotId: { in: reserved.map((a) => a.lotId) } };
  }

  const total = await db.inventoryTransaction.count({ where });
  const latest = await db.inventoryTransaction.findMany({
    where,
    include: TRANSACTION_INCLUDE,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    take: JOURNEY_LIMIT,
  });
  const previous = new Map<string, number>();
  const events = latest.reverse().map((t) => {
    // Time since the previous step of the same plate (or lot, for loose cartons).
    const key = String(t.lpnId ?? t.toLpnId ?? `lot${t.lotId}`);
    const last = previous.get(key);
    previous.set(key, t.occurredAt.getTime());
    return { ...t, sincePreviousMin: last === undefined ? null : Math.round((t.occurredAt.getTime() - last) / 60_000) };
  });

  const lotIds = [...new Set(events.map((e) => e.lotId))];
  const skuIds = [...new Set(events.map((e) => e.skuId))];
  const lpnIds = [...new Set(events.flatMap((e) => [e.lpnId, e.toLpnId]).filter((id): id is number => id !== null))];
  const [lpns, balances] = await Promise.all([
    db.lpn.findMany({ where: { id: { in: lpnIds } }, orderBy: { code: "asc" } }),
    db.inventoryBalance.findMany({ where: lpn ? { lpnId: lpn.id } : sku ? { skuId: sku.id } : { lotId: { in: lotIds } } }),
  ]);
  const one = skuIds.length === 1 ? events[0].sku : null;
  const sum = (rows: { quantity: number }[]) => rows.reduce((total, r) => total + r.quantity, 0);
  const effective = events.filter((e) => e.type !== "REVERSAL" && !e.reversedBy);

  const used = await db.allocation.findMany({
    where: { lotId: { in: lotIds }, status: { not: "RELEASED" }, lineId: { not: null }, ...(sku ? { skuId: sku.id } : {}) },
    include: { line: { include: { outboundOrder: { include: { customer: true, shipment: true } } } } },
    orderBy: { id: "desc" },
    take: 400,
  });
  const byOrder = new Map<string, Journey["outbound"][number]>();
  const pods = new Map((await db.proofOfDelivery.findMany({ where: { orderNo: { in: used.map((a) => a.line!.outboundOrder.orderNo) } } })).map((p) => [p.orderNo, p]));
  for (const a of used) {
    const o = a.line!.outboundOrder;
    const row = byOrder.get(o.orderNo) ?? { orderNo: o.orderNo, customer: o.customer.name, quantity: 0, allocatedAt: a.createdAt, dispatchedAt: o.dispatchedAt, deliveredAt: o.deliveredAt, shipmentNo: o.shipment?.shipmentNo ?? null, recipient: pods.get(o.orderNo)?.recipientRef ?? null };
    row.quantity += a.status === "PICKED" ? a.pickedQty : a.quantity;
    byOrder.set(o.orderNo, row);
  }

  return {
    outbound: [...byOrder.values()].slice(0, 40),
    kind,
    code: term,
    sku: one ? { code: one.code, name: one.name } : null,
    events,
    total,
    lpns,
    lots: [...new Map(events.map((e) => [e.lotId, { id: e.lotId, lotNo: e.lot.lotNo }])).values()],
    // Totals only make sense when the whole history is on the page and it is one product.
    totals:
      one && total <= JOURNEY_LIMIT
        ? {
            received: sum(effective.filter((e) => e.type === "RECEIPT")),
            dispatched: sum(effective.filter((e) => e.type === "SHIP")),
            onHand: sum(balances),
            looseUnits: sum(balances.filter((b) => b.lpnId === null)),
            uom: one.baseUom,
          }
        : null,
    documents: [...new Set(events.flatMap((e) => (e.referenceId ? [e.referenceId] : [])))],
  };
}
