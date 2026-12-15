/**
 * Master data of the outbound module. Only adds: safe to run again, and it posts no movement.
 * Customers, routes, addresses, distances and kits are synthetic (ASSUMPTIONS.md A-26 on).
 */
import type { PrismaClient } from "../../generated/prisma/client";
import { demoBarcode } from "../../domain/catalog";
import { VIRTUAL } from "../../domain/movements";
import { PACK_TOLERANCE_PCT } from "../../domain/outbound";

const KEY = "outboundSeed";

export const ROUTES = [
  { code: "R1", name: "Thủ Đức – Dĩ An", area: "Thủ Đức and Dĩ An", distanceKm: 9, driveMinutes: 30 },
  { code: "R2", name: "Bình Thạnh – Phú Nhuận", area: "Bình Thạnh and Phú Nhuận", distanceKm: 17, driveMinutes: 50 },
  { code: "R3", name: "District 1 – District 4", area: "Central districts", distanceKm: 20, driveMinutes: 60 },
  { code: "R4", name: "District 7 – Nhà Bè", area: "Southern districts", distanceKm: 26, driveMinutes: 70 },
  { code: "R5", name: "Tân Bình – Tân Phú", area: "Western districts", distanceKm: 24, driveMinutes: 70 },
  { code: "R6", name: "Gò Vấp – District 12", area: "Northern districts", distanceKm: 19, driveMinutes: 55 },
  { code: "R7", name: "Biên Hòa", area: "Biên Hòa, Đồng Nai", distanceKm: 22, driveMinutes: 50 },
  { code: "R8", name: "Thủ Dầu Một", area: "Bình Dương", distanceKm: 23, driveMinutes: 55 },
];

export const KITS = [
  { code: "KIT-BSS", name: "Basic Switch and Socket Kit", family: "WIRING_DEVICE", minutes: 4, parts: [["WD-SW1-WH", 4], ["WD-SK3-WH", 4], ["WD-PL1-WH", 8], ["WD-BXF", 8]] },
  { code: "KIT-REA", name: "Residential Electrical Accessories Kit", family: "WIRING_DEVICE", minutes: 6, parts: [["WD-SW2-WH", 6], ["WD-SK3-WH", 6], ["WD-PL3-WH", 6], ["WD-BXF", 6]] },
  { code: "KIT-CPK", name: "Circuit Protection Kit", family: "PROTECTION", minutes: 10, parts: [["CB-ENC-08", 1], ["CB-RCCB-2P40", 1], ["CB-MCB-1P16", 4], ["CB-MCB-1P20", 2]] },
  { code: "KIT-SRI", name: "Small Retail Installation Kit", family: "PROTECTION", minutes: 8, parts: [["CB-MCB-1P16", 6], ["WD-SW1-WH", 6], ["WD-PL1-WH", 6], ["WD-BXF", 6]] },
] as const;

const WINDOWS = ["08:00–12:00", "09:00–12:00", "13:00–17:00", "14:00–18:00"];

const WORKERS = [
  ...Array.from({ length: 8 }, (_, i) => ({ code: `U${String(16 + i).padStart(3, "0")}`, name: `Demo Picker ${i + 2}`, role: "PICKER" as const })),
  { code: "U024", name: "Demo Packer 2", role: "PACKING_VAS_OPERATOR" as const },
  { code: "U025", name: "Demo Packer 3", role: "PACKING_VAS_OPERATOR" as const },
  { code: "U026", name: "Demo Loader 2", role: "DISPATCH_OFFICER" as const },
];

export async function ensureOutbound(db: PrismaClient) {
  if (await db.systemMeta.findUnique({ where: { key: KEY } })) return false;

  for (const route of ROUTES) await db.deliveryRoute.upsert({ where: { code: route.code }, create: route, update: {} });
  for (let i = 1; i <= 200; i++) {
    const n = String(i).padStart(3, "0");
    const route = ROUTES[(i - 1) % ROUTES.length];
    await db.customer.upsert({
      where: { code: `ST-${n}` },
      update: {},
      create: {
        code: `ST-${n}`, name: `Volt Retail ${n}`, route: route.code, dropSequence: Math.floor((i - 1) / ROUTES.length) + 1,
        deliveryArea: route.area, address: `${10 + ((i * 7) % 290)} Demo Street, ${route.area} (simulated)`,
        latitude: Math.round((10.76 + ((i * 13) % 100) / 1000) * 10000) / 10000,
        longitude: Math.round((106.66 + ((i * 29) % 120) / 1000) * 10000) / 10000,
        timeWindow: WINDOWS[i % WINDOWS.length], priority: i % 10 === 0 ? 1 : i % 4 === 0 ? 2 : 3, contactRef: `CONTACT-${n}`,
      },
    });
  }

  const locations = [
    { code: VIRTUAL.KIT, type: "VIRTUAL" as const },
    ...["PL-CONV", "PICK-RUN", "DROP-1", "DROP-2"].map((code) => ({ code, type: "MOBILE" as const })),
  ];
  for (const location of locations) await db.location.upsert({ where: { code: location.code }, create: location, update: {} });
  for (const user of WORKERS) await db.user.upsert({ where: { code: user.code }, create: user, update: {} });

  await db.designParameter.upsert({
    where: { key: "packTolerancePct" },
    update: {},
    create: { key: "packTolerancePct", label: "Packing weight tolerance", value: String(PACK_TOLERANCE_PCT), unit: "%", status: "ASSUMPTION", source: "Operation document; no other source states it" },
  });

  let index = 900;
  for (const kit of KITS) {
    const parts = await Promise.all(kit.parts.map(async ([code, quantity]) => ({ sku: await db.sku.findUnique({ where: { code } }), quantity })));
    if (parts.some((p) => !p.sku)) continue;
    const content = parts.reduce((n, p) => n + p.sku!.unitWeightKg * p.quantity, 0);
    const weight = Math.round((content + 0.12) * 1000) / 1000;
    const cost = parts.reduce((n, p) => n + (p.sku!.unitCostVnd ?? 0) * p.quantity, 0);
    const sku = await db.sku.upsert({
      where: { code: kit.code },
      update: {},
      create: {
        code: kit.code, name: kit.name, description: "Demonstration kit. Not a certified product set.", brand: "Schneider Electric", subcategory: "Kit",
        barcode: demoBarcode(++index), family: kit.family, baseUom: "kit", unitsPerCarton: 10, unitsPerPallet: 200, unitWeightKg: weight,
        valueClass: "B", velocityClass: "B", pickType: "KIT", unitCostVnd: cost, sellingPriceVnd: Math.round((cost * 1.3) / 500) * 500,
        lengthMm: 260, widthMm: 180, heightMm: 120,
      },
    });
    await db.kitSpec.upsert({
      where: { skuId: sku.id },
      update: {},
      create: { skuId: sku.id, labels: "Kit label and circuit labels", packaging: "Printed carton with insert", expectedWeightKg: weight, assemblyMinutes: kit.minutes },
    });
    for (const part of parts) {
      await db.kitComponent.upsert({
        where: { kitSkuId_componentId: { kitSkuId: sku.id, componentId: part.sku!.id } },
        update: {},
        create: { kitSkuId: sku.id, componentId: part.sku!.id, quantity: part.quantity },
      });
    }
  }
  await db.systemMeta.create({ data: { key: KEY, value: new Date().toISOString() } });
  return true;
}
