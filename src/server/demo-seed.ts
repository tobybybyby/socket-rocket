/**
 * Builds the demonstration data set. All stock is created through the posting service,
 * so balances always reconcile with the ledger. Deterministic apart from the "now" anchor.
 * Everything written here is SIMULATED: it is not a record of the real warehouse.
 */
import { FLEET } from "../config/fleet";
import skuData from "../../prisma/data/skus.json";
import { ZONES, RACK, RACK_ROWS, PICK_STRIP, DOCKS } from "../config/layout";
import { brandOf, demoAttributes, demoBarcode, laneCartons, subcategoryOf } from "../domain/catalog";
import { isBreaker, maxLevelFor } from "../domain/putaway";
import { VIRTUAL } from "../domain/movements";
import { ROLES, type RoleCode } from "../domain/rbac";
import type { PrismaClient } from "../generated/prisma/client";
import type { AbcClass, LocationType, ProductFamily } from "../generated/prisma/enums";
import { postMovement, reverseTransaction, type MovementInput } from "./ledger";
import { DESIGN_PARAMETERS, SCHEDULE_BLOCKS } from "./reference-data";

export const SEED_VERSION = "2";
/** Days of simulated receiving and full-pallet dispatch before "now". */
const HISTORY_DAYS = 30;
const ICT_OFFSET = 7 * 3_600_000;
const PALLET_FACE_SKUS = ["CB-ENC-12", "CB-ENC-18", "WD-SW1-WH", "WD-SKD-WH", "WD-PL1-WH", "WD-PL2-WH", "WD-BXF"];
const RESERVE_PALLETS: Record<ProductFamily, number> = { WIRE: 150, WIRING_DEVICE: 70, PROTECTION: 90 };
const DAY = 86_400_000;

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

type LocationSeed = {
  code: string;
  type: LocationType;
  zoneId?: number;
  rackRow?: string;
  bay?: number;
  level?: number;
  position?: number;
  maxWeightKg?: number;
  caged?: boolean;
  assignedSkuId?: number;
};

export async function seedDemo(db: PrismaClient, now = new Date()) {
  if ((await db.sku.count()) > 0) throw new Error("Database is not empty. Use `npm run db:reset`.");
  const rnd = random(20261213);

  await db.user.createMany({
    data: (Object.keys(ROLES) as RoleCode[]).map((role, i) => ({ code: `U${pad(i + 1, 3)}`, name: `Demo ${ROLES[role]}`, role })),
  });
  const users = Object.fromEntries((await db.user.findMany()).map((u) => [u.role, u.id])) as Record<RoleCode, number>;

  await db.zone.createMany({ data: ZONES });
  const zones = Object.fromEntries((await db.zone.findMany()).map((zone) => [zone.code, zone.id]));

  await db.supplier.createMany({
    data: [
      { code: "SUP-WIRE", name: "Wire supplier (CADIVI range, demo)", imported: false, leadTimeDays: 7, orderCycleDays: 14 },
      { code: "SUP-DEVICE", name: "Wiring device supplier (Schneider range, demo)", imported: false, leadTimeDays: 7, orderCycleDays: 14 },
      { code: "SUP-IMPORT", name: "Protection supplier, imported (Schneider range, demo)", imported: true, leadTimeDays: 42, orderCycleDays: 28 },
    ],
  });
  const suppliers = Object.fromEntries((await db.supplier.findMany()).map((s) => [s.code, s.id]));
  const supplierFor = { WIRE: suppliers["SUP-WIRE"], WIRING_DEVICE: suppliers["SUP-DEVICE"], PROTECTION: suppliers["SUP-IMPORT"] };

  await db.sku.createMany({
    data: skuData.map(({ description, ...s }, index) => {
      const family = s.family as ProductFamily;
      return {
        ...s,
        ...demoAttributes(s.code, s.unitsPerPallet),
        name: description,
        description: `${subcategoryOf(s.code)} in the ${brandOf(family)} range. Demonstration record: not manufacturer data.`,
        brand: brandOf(family),
        subcategory: subcategoryOf(s.code),
        barcode: demoBarcode(index + 1),
        preferredZone: family === "WIRE" ? "RESERVE" : "PICK",
        family,
        valueClass: s.valueClass as AbcClass,
        velocityClass: s.velocityClass as AbcClass,
        pickType: family === "WIRE" ? "WIRE_CAGE" : PALLET_FACE_SKUS.includes(s.code) ? "PALLET_FACE" : "CARTON_FLOW",
        supplierId: supplierFor[family],
      } as const;
    }),
  });
  const skus = await db.sku.findMany({ orderBy: { code: "asc" } });

  // ── Locations ──
  const locations: LocationSeed[] = Object.values(VIRTUAL).map((code) => ({ code, type: "VIRTUAL" }));
  for (const rack of RACK_ROWS) {
    for (let bay = 1; bay <= RACK.bays; bay++) {
      for (let level = 1; level <= RACK.levels; level++) {
        for (let position = 1; position <= RACK.positionsPerBay; position++) {
          locations.push({
            code: `${rack.row}-S${pad(bay)}-L${pad(level)}-P${pad(position)}`,
            type: "RESERVE",
            zoneId: zones.RESERVE,
            rackRow: rack.row,
            bay,
            level,
            position,
            maxWeightKg: 1000,
            caged: rack.allocation === "WIRE",
          });
        }
      }
    }
  }

  const faceSkus = PALLET_FACE_SKUS.map((code) => skus.find((s) => s.code === code)!);
  faceSkus.forEach((sku, i) =>
    locations.push({ code: `PF-${pad(i + 1)}`, type: "PICK_FACE", zoneId: zones.PICK, assignedSkuId: sku.id }),
  );

  // Carton-flow lanes: 2 per fast SKU (34), the other 113 shared by the slow SKUs.
  const flowSkus = skus.filter((s) => s.family !== "WIRE");
  const fast = flowSkus.filter((s) => s.velocityClass === "A");
  const slow = flowSkus.filter((s) => s.velocityClass !== "A");
  const lanes = new Map(fast.map((s) => [s.id, 2]));
  const fixed: Record<string, number> = { "CB-ENC-08": 9, "WD-SK3-WH": 3, "WD-PL3-WH": 3 };
  for (const s of slow) lanes.set(s.id, fixed[s.code] ?? 1);
  const unfixed = slow.filter((s) => !(s.code in fixed));
  const flexible = [...unfixed.filter((s) => !isBreaker(s.code)), ...unfixed.filter((s) => isBreaker(s.code))];
  const assigned = [...lanes.values()].reduce((a, b) => a + b, 0);
  for (let i = 0; i < PICK_STRIP.cartonFlow.lanesInUse - assigned; i++) {
    const s = flexible[i % flexible.length];
    lanes.set(s.id, lanes.get(s.id)! + 1);
  }
  const laneOwners = [...fast, ...slow].flatMap((s) => Array<number>(lanes.get(s.id)!).fill(s.id));
  let lane = 0;
  // Level 2 is filled first so fast movers sit at the easiest height.
  for (const level of [2, 1, 3]) {
    for (let bay = 1; bay <= PICK_STRIP.cartonFlow.bays; bay++) {
      for (let n = 1; n <= PICK_STRIP.cartonFlow.lanesPerLevel; n++) {
        locations.push({
          code: `CF${pad(bay)}-L${level}-N${n}`,
          type: "CARTON_LANE",
          zoneId: zones.PICK,
          bay,
          level,
          position: n,
          assignedSkuId: laneOwners[lane++],
        });
      }
    }
  }

  for (let l = 1; l <= 7; l++)
    for (let p = 1; p <= 3; p++) locations.push({ code: `IN-S${l}-${p}`, type: "INBOUND_STAGING", zoneId: zones.INBOUND, position: p });
  for (let l = 1; l <= 8; l++)
    for (let p = 1; p <= 4; p++) locations.push({ code: `OUT-S${l}-${p}`, type: "OUTBOUND_STAGING", zoneId: zones.OUTBOUND, position: p });
  locations.push({ code: "QUAR-01", type: "QUARANTINE", zoneId: zones.QUARANTINE });
  locations.push({ code: "RTV-01", type: "RTV", zoneId: zones.WING });
  for (const name of ["EMPTY-PALLET", "PACKAGING", "SUPPLIES", "RESERVE"]) {
    locations.push({ code: `WING-${name}`, type: "WING_STORAGE", zoneId: zones.WING });
  }
  for (let n = 1; n <= 2; n++) locations.push({ code: `PACK-${n}`, type: "PACKING", zoneId: zones.PACK });
  for (let n = 1; n <= 3; n++) locations.push({ code: `KIT-${n}`, type: "KITTING", zoneId: zones.KIT });
  for (let n = 1; n <= 7; n++) locations.push({ code: `KB-${pad(n)}`, type: "KIT_BUFFER", zoneId: zones.KITBUF });
  for (const dock of DOCKS) {
    locations.push({ code: `DOCK-${dock.code}`, type: "DOCK", zoneId: dock.role === "Outbound" ? zones.OUTBOUND : zones.INBOUND });
  }
  await db.location.createMany({ data: locations });
  const loc = new Map((await db.location.findMany()).map((l) => [l.code, l]));
  const id = (code: string) => loc.get(code)!.id;

  // ── Stock ──
  const free = new Set([...loc.values()].filter((l) => l.type === "RESERVE").map((l) => l.code));
  const rowOrder = (family: ProductFamily) => RACK_ROWS.filter((r) => r.allocation === family).map((r) => r.row);

  /** Class A near the axis at level 2, B in the middle at level 3, C at the back and high. */
  function reservePosition(sku: (typeof skus)[number], weightKg: number) {
    const max = maxLevelFor({ skuCode: sku.code, family: sku.family, weightKg });
    const bay = { A: 1, B: 4, C: 8 }[sku.velocityClass];
    const level = Math.min({ A: 2, B: 3, C: 5 }[sku.velocityClass], max);
    const rows = rowOrder(sku.family);
    const best = [...free]
      .map((code) => loc.get(code)!)
      .filter((l) => rows.includes(l.rackRow!) && l.level! <= max)
      .map((l) => ({ l, score: Math.abs(l.bay! - bay) * 3 + Math.abs(l.level! - level) * 4 + rnd() * 6 }))
      .sort((a, b) => a.score - b.score)[0];
    if (!best) throw new Error(`No reserve position left for ${sku.code}`);
    free.delete(best.l.code);
    return best.l;
  }

  let lpnNo = 0;
  let lotNo = 0;
  const post = (input: Omit<MovementInput, "origin">) => postMovement(db, { ...input, origin: "SEED_SIMULATED" });

  async function receivePallet(sku: (typeof skus)[number], quantity: number, at: Date, stagingCode: string) {
    lotNo++;
    const day = at.toISOString().slice(2, 10).replaceAll("-", "");
    const lot = await db.lot.create({ data: { skuId: sku.id, lotNo: `L${day}-${pad(lotNo, 4)}`, receivedAt: at } });
    const lpn = await db.lpn.create({
      data: { code: `LPN-${pad(++lpnNo, 6)}`, type: sku.family === "WIRE" ? "REEL_PALLET" : "PALLET", createdAt: at },
    });
    const base = { skuId: sku.id, lotId: lot.id, quantity };
    await post({
      ...base,
      type: "RECEIPT",
      operatorId: users.RECEIVING_OPERATOR,
      fromLocationId: id(VIRTUAL.SUPPLIER),
      toLocationId: id(stagingCode),
      fromStatus: null,
      toStatus: "AWAITING_PUTAWAY",
      toLpnId: lpn.id,
      occurredAt: at,
      referenceType: "DEMO_ASN",
      referenceId: `ASN-DEMO-${lot.lotNo}`,
    });
    return { sku, lot, lpn, quantity, base, stagingCode, at };
  }

  async function putAway(p: Awaited<ReturnType<typeof receivePallet>>, minutes = 30 + Math.floor(rnd() * 45)) {
    const target = reservePosition(p.sku, p.quantity * p.sku.unitWeightKg);
    const tx = await post({
      ...p.base,
      type: "PUTAWAY",
      operatorId: users.FORKLIFT_OPERATOR,
      fromLocationId: id(p.stagingCode),
      toLocationId: target.id,
      fromStatus: "AWAITING_PUTAWAY",
      toStatus: "AVAILABLE",
      lpnId: p.lpn.id,
      toLpnId: p.lpn.id,
      occurredAt: new Date(p.at.getTime() + minutes * 60_000),
    });
    return { ...p, target, tx };
  }

  /** A full pallet leaves whole: staged, loaded, shipped. */
  let shipmentNo = 0;
  async function dispatch(p: Awaited<ReturnType<typeof putAway>>, at: Date) {
    const staging = `OUT-S${(shipmentNo % 8) + 1}-1`;
    const dock = `DOCK-O${(shipmentNo % 3) + 1}`;
    const common = { ...p.base, lpnId: p.lpn.id, referenceType: "DEMO_SHIPMENT", referenceId: `SHP-DEMO-${pad(++shipmentNo, 4)}` };
    const later = (minutes: number) => new Date(at.getTime() + minutes * 60_000);
    await post({
      ...common, type: "STAGE", operatorId: users.DISPATCH_OFFICER, toLpnId: p.lpn.id,
      fromLocationId: p.target.id, toLocationId: id(staging), fromStatus: "AVAILABLE", toStatus: "STAGED", occurredAt: at,
    });
    const loadedAt = 20 + Math.floor(rnd() * 40);
    await post({
      ...common, type: "LOAD", operatorId: users.DISPATCH_OFFICER, toLpnId: p.lpn.id,
      fromLocationId: id(staging), toLocationId: id(dock), fromStatus: "STAGED", toStatus: "LOADED", occurredAt: later(loadedAt),
    });
    await post({
      ...common, type: "SHIP", operatorId: users.DISPATCH_OFFICER, toLpnId: null,
      fromLocationId: id(dock), toLocationId: id(VIRTUAL.CUSTOMER), fromStatus: "LOADED", toStatus: null,
      occurredAt: later(loadedAt + 10 + Math.floor(rnd() * 20)),
    });
    free.add(p.target.code);
  }

  // Opening stock, received before the history window.
  const stored: Awaited<ReturnType<typeof putAway>>[] = [];
  const weight = { A: 3, B: 2, C: 1 };
  for (const family of Object.keys(RESERVE_PALLETS) as ProductFamily[]) {
    const list = skus.filter((s) => s.family === family);
    const total = list.reduce((sum, s) => sum + weight[s.velocityClass], 0);
    for (const sku of list) {
      const count = Math.max(1, Math.round((RESERVE_PALLETS[family] * weight[sku.velocityClass]) / total));
      for (let i = 0; i < count; i++) {
        const age = HISTORY_DAYS + 1 + Math.floor(rnd() * 45);
        const at = new Date(now.getTime() - age * DAY - Math.floor(rnd() * 6) * 3_600_000);
        stored.push(await putAway(await receivePallet(sku, sku.unitsPerPallet, at, "IN-S1-1")));
      }
    }
  }

  // History: each past day ships the oldest full pallets (FIFO) and receives the same SKUs again.
  const todayStart = Math.floor((now.getTime() + ICT_OFFSET) / DAY) * DAY - ICT_OFFSET;
  const oldestFirst = [...stored].sort((a, b) => a.at.getTime() - b.at.getTime());
  let next = 0;
  for (let daysAgo = HISTORY_DAYS; daysAgo >= 0; daysAgo--) {
    const dayStart = todayStart - daysAgo * DAY;
    const count = daysAgo === 0 ? 6 : 5 + Math.floor(rnd() * 5);
    for (let i = 0; i < count && next < oldestFirst.length; i++) {
      // Receiving 08:00-15:00 and dispatch 09:00-15:00 Vietnam time. Today stops short of "now".
      let inAt = dayStart + 8 * 3_600_000 + Math.floor(rnd() * 7 * 3_600_000);
      let outAt = dayStart + 9 * 3_600_000 + Math.floor(rnd() * 6 * 3_600_000);
      if (daysAgo === 0) {
        // From 06:00 up to early enough that the last dispatch has finished by "now".
        const shiftStart = dayStart + 6 * 3_600_000;
        const elapsed = now.getTime() - shiftStart - 100 * 60_000;
        if (elapsed <= 0) break;
        inAt = shiftStart + Math.floor(elapsed * ((i + 0.2) / count));
        outAt = inAt;
      }
      const leaving = oldestFirst[next++];
      await dispatch(leaving, new Date(outAt));
      stored.splice(stored.indexOf(leaving), 1);
      stored.push(await putAway(await receivePallet(leaving.sku, leaving.sku.unitsPerPallet, new Date(inAt), "IN-S1-1")));
    }
  }

  // Pick locations are filled from reserve, oldest lot first (FIFO).
  const yesterday = new Date(now.getTime() - DAY);
  const donors = (skuId: number) => stored.filter((p) => p.sku.id === skuId).sort((a, b) => a.at.getTime() - b.at.getTime());

  for (const [i, sku] of faceSkus.entries()) {
    const extra = await putAway(await receivePallet(sku, sku.unitsPerPallet, new Date(now.getTime() - 2 * DAY), "IN-S1-1"));
    await post({
      ...extra.base,
      type: "REPLENISHMENT",
      operatorId: users.FORKLIFT_OPERATOR,
      fromLocationId: extra.target.id,
      toLocationId: id(`PF-${pad(i + 1)}`),
      fromStatus: "AVAILABLE",
      toStatus: "AVAILABLE",
      lpnId: extra.lpn.id,
      toLpnId: extra.lpn.id,
      occurredAt: yesterday,
    });
  }

  const laneLocations = [...loc.values()].filter((l) => l.type === "CARTON_LANE" && l.assignedSkuId);
  const taken = new Map<number, number>(); // donor LPN id → units already moved
  for (const target of laneLocations) {
    const sku = skus.find((s) => s.id === target.assignedSkuId)!;
    let quantity = (1 + Math.floor(rnd() * laneCartons(sku.code))) * sku.unitsPerCarton;
    for (const donor of donors(sku.id)) {
      const move = Math.min(donor.quantity - (taken.get(donor.lpn.id) ?? 0), quantity);
      if (move <= 0) continue;
      await post({
        ...donor.base,
        quantity: move,
        type: "REPLENISHMENT",
        operatorId: users.FORKLIFT_OPERATOR,
        fromLocationId: donor.target.id,
        toLocationId: target.id,
        fromStatus: "AVAILABLE",
        toStatus: "AVAILABLE",
        lpnId: donor.lpn.id,
        toLpnId: null,
        occurredAt: yesterday,
      });
      taken.set(donor.lpn.id, (taken.get(donor.lpn.id) ?? 0) + move);
      quantity -= move;
      if (quantity === 0) break;
    }
  }

  // Situations a supervisor should see: pallets waiting for put-away, one quality hold, one corrected mistake.
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const bySku = (code: string) => skus.find((s) => s.code === code)!;
  for (const [i, code] of ["WR-CV25-RD", "CB-MCB-1P16", "WD-SK3-WH"].entries()) {
    await receivePallet(bySku(code), bySku(code).unitsPerPallet, minutesAgo(90 - i * 10), `IN-S2-${i + 1}`);
  }

  const reason = "Demo: outer cartons crushed on arrival";
  const damaged = await receivePallet(bySku("CB-RCCB-2P40"), bySku("CB-RCCB-2P40").unitsPerPallet, minutesAgo(150), "IN-S3-1");
  await post({
    ...damaged.base,
    type: "STATUS_CHANGE",
    operatorId: users.QC_INSPECTOR,
    fromLocationId: id("IN-S3-1"),
    toLocationId: id("QUAR-01"),
    fromStatus: "AWAITING_PUTAWAY",
    toStatus: "HOLD",
    lpnId: damaged.lpn.id,
    toLpnId: damaged.lpn.id,
    reason,
    occurredAt: minutesAgo(130),
  });
  await db.qualityHold.create({
    data: {
      lpnCode: damaged.lpn.code, skuCode: damaged.sku.code, quantity: damaged.quantity,
      reason, condition: "DAMAGED", openedAt: minutesAgo(130),
    },
  });

  const moved = await putAway(await receivePallet(bySku("WD-SW2-WH"), bySku("WD-SW2-WH").unitsPerPallet, minutesAgo(75), "IN-S4-1"));
  await reverseTransaction(db, {
    transactionId: moved.tx.id,
    operatorId: users.SHIFT_SUPERVISOR,
    origin: "SEED_SIMULATED",
    occurredAt: minutesAgo(20),
    reason: "Demo: put-away confirmed before the pallet left staging",
  });

  // Maximum stock: two pallets more than the SKU holds after seeding.
  const held = await db.inventoryBalance.groupBy({ by: ["skuId"], _sum: { quantity: true } });
  for (const sku of skus) {
    const onHand = held.find((h) => h.skuId === sku.id)?._sum.quantity ?? 0;
    const pallets = Math.ceil(onHand / sku.unitsPerPallet) + 2;
    await db.sku.update({ where: { id: sku.id }, data: { maxQty: pallets * sku.unitsPerPallet } });
  }

  await db.scheduleBlock.createMany({ data: SCHEDULE_BLOCKS.map((b) => ({ ...b })) });
  await db.designParameter.createMany({ data: DESIGN_PARAMETERS });
  const equipment = (prefix: string, type: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({ code: `${prefix}-${i + 1}`, type, status: "Available" }));
  await db.equipment.createMany({
    data: [
      ...equipment("RT", "Reach truck", FLEET.reachTrucks),
      ...equipment("LL", "Low-level order picker", 3),
      ...equipment("PJ", "Electric pallet jack", FLEET.electricPalletTrucks),
      { code: "CONV-01", type: "Pick-and-pass conveyor (WCS)", status: "Simulated" },
      { code: "PTL-01", type: "Pick-to-light controller (WCS)", status: "Simulated" },
      { code: "SCALE-01", type: "Packing scale (WCS)", status: "Simulated" },
    ],
  });
  await db.systemMeta.createMany({
    data: [
      { key: "seedVersion", value: SEED_VERSION },
      { key: "seededAt", value: now.toISOString() },
    ],
  });
}
