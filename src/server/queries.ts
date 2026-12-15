/** Read models for the enquiry screens. No business rules and no writes. */
import type { Prisma, PrismaClient } from "../generated/prisma/client";
import type { MovementType } from "../generated/prisma/enums";

export const TRANSACTION_INCLUDE = {
  sku: true,
  lot: true,
  lpn: true,
  toLpn: true,
  operator: true,
  fromLocation: true,
  toLocation: true,
  reversedBy: true,
} satisfies Prisma.InventoryTransactionInclude;

export type TransactionRow = Prisma.InventoryTransactionGetPayload<{ include: typeof TRANSACTION_INCLUDE }>;

export const STOCK_INCLUDE = {
  sku: true,
  lot: true,
  lpn: true,
  location: { include: { zone: true } },
} satisfies Prisma.InventoryBalanceInclude;

export type StockRow = Prisma.InventoryBalanceGetPayload<{ include: typeof STOCK_INCLUDE }>;

const newestFirst = [{ occurredAt: "desc" }, { id: "desc" }] satisfies Prisma.InventoryTransactionOrderByWithRelationInput[];
const oldestFirst = [{ occurredAt: "asc" }, { id: "asc" }] satisfies Prisma.InventoryTransactionOrderByWithRelationInput[];

export const LEDGER_PAGE_SIZE = 50;

export function ledgerFilter(q: string, type?: MovementType): Prisma.InventoryTransactionWhereInput {
  const term = q.trim();
  const txId = /^TX-?(\d{1,9})$/i.exec(term);
  return {
    ...(type ? { type } : {}),
    ...(term
      ? {
          OR: [
            ...(txId ? [{ id: Number(txId[1]) }] : []),
            { sku: { code: { contains: term } } },
            { lpn: { code: { contains: term } } },
            { toLpn: { code: { contains: term } } },
            { lot: { lotNo: { contains: term } } },
            { fromLocation: { code: { contains: term } } },
            { toLocation: { code: { contains: term } } },
            { operator: { name: { contains: term } } },
          ],
        }
      : {}),
  };
}

export async function ledgerPage(db: PrismaClient, q: string, type: MovementType | undefined, page: number) {
  const where = ledgerFilter(q, type);
  const total = await db.inventoryTransaction.count({ where });
  const pages = Math.max(1, Math.ceil(total / LEDGER_PAGE_SIZE));
  const current = Math.min(Math.max(1, page), pages);
  const rows = await db.inventoryTransaction.findMany({
    where,
    include: TRANSACTION_INCLUDE,
    orderBy: newestFirst,
    skip: (current - 1) * LEDGER_PAGE_SIZE,
    take: LEDGER_PAGE_SIZE,
  });
  return { rows, total, pages, page: current };
}

export function transaction(db: PrismaClient, id: number) {
  return db.inventoryTransaction.findUnique({ where: { id }, include: TRANSACTION_INCLUDE });
}

export function stock(db: PrismaClient, where: Prisma.InventoryBalanceWhereInput = {}) {
  return db.inventoryBalance.findMany({
    where,
    include: STOCK_INCLUDE,
    orderBy: [{ sku: { code: "asc" } }, { lot: { receivedAt: "asc" } }],
  });
}

export async function lpnTrace(db: PrismaClient, code: string) {
  const lpn = await db.lpn.findUnique({ where: { code } });
  if (!lpn) return null;
  const [balances, history] = await Promise.all([
    stock(db, { lpnId: lpn.id }),
    db.inventoryTransaction.findMany({
      where: { OR: [{ lpnId: lpn.id }, { toLpnId: lpn.id }] },
      include: TRANSACTION_INCLUDE,
      orderBy: oldestFirst,
    }),
  ]);
  return { lpn, balances, history };
}

/** A lot follows the goods after they leave their pallet, for example into a carton-flow lane. */
export async function lotTrace(db: PrismaClient, id: number) {
  const lot = await db.lot.findUnique({ where: { id }, include: { sku: true } });
  if (!lot) return null;
  const [balances, history] = await Promise.all([
    stock(db, { lotId: id }),
    db.inventoryTransaction.findMany({ where: { lotId: id }, include: TRANSACTION_INCLUDE, orderBy: oldestFirst }),
  ]);
  return { lot, balances, history };
}

export const HISTORY_LIMIT = 100;

export async function locationDetail(db: PrismaClient, code: string) {
  const location = await db.location.findUnique({ where: { code }, include: { zone: true, assignedSku: true } });
  if (!location || location.type === "VIRTUAL") return null;
  const where = { OR: [{ fromLocationId: location.id }, { toLocationId: location.id }] };
  const [balances, history, total, audit] = await Promise.all([
    stock(db, { locationId: location.id }),
    db.inventoryTransaction.findMany({ where, include: TRANSACTION_INCLUDE, orderBy: newestFirst, take: HISTORY_LIMIT }),
    db.inventoryTransaction.count({ where }),
    auditTrail(db, "Location", code),
  ]);
  return { location, balances, history, total, audit };
}

export async function skuDetail(db: PrismaClient, code: string) {
  const sku = await db.sku.findUnique({ where: { code }, include: { supplier: true, homeLocations: { orderBy: { code: "asc" } } } });
  if (!sku) return null;
  const [balances, history, total, audit] = await Promise.all([
    stock(db, { skuId: sku.id }),
    db.inventoryTransaction.findMany({ where: { skuId: sku.id }, include: TRANSACTION_INCLUDE, orderBy: newestFirst, take: HISTORY_LIMIT }),
    db.inventoryTransaction.count({ where: { skuId: sku.id } }),
    auditTrail(db, "Sku", code),
  ]);
  return { sku, balances, history, total, audit };
}

export function auditTrail(db: PrismaClient, entityType: string, entityId: string) {
  return db.auditLog.findMany({ where: { entityType, entityId }, include: { user: true }, orderBy: { id: "desc" }, take: 20 });
}

export function locationRows(db: PrismaClient) {
  return db.location.findMany({
    where: { type: { not: "VIRTUAL" } },
    include: { zone: true, assignedSku: true, balances: { include: { sku: true, lpn: true } } },
    orderBy: { code: "asc" },
  });
}

/** When stock last moved into or out of each location. */
export async function lastMovements(db: PrismaClient) {
  const txs = await db.inventoryTransaction.findMany({ select: { fromLocationId: true, toLocationId: true, occurredAt: true } });
  const last = new Map<number, Date>();
  for (const t of txs) {
    for (const id of [t.fromLocationId, t.toLocationId]) {
      if (!last.has(id) || last.get(id)! < t.occurredAt) last.set(id, t.occurredAt);
    }
  }
  return last;
}
