/**
 * Product and location attributes derived from codes and design assumptions.
 * Everything generated here is demonstration data (ASSUMPTIONS.md A-14), not manufacturer data.
 */
import type { PalletProfile } from "./putaway";

const SUBCATEGORIES: [RegExp, string, { cost: number; unit: [number, number, number] }][] = [
  [/^CB-MCB/, "Miniature circuit breaker", { cost: 85_000, unit: [18, 75, 80] }],
  [/^CB-RCCB/, "Residual current circuit breaker", { cost: 520_000, unit: [36, 75, 80] }],
  [/^CB-RCBO/, "RCBO", { cost: 610_000, unit: [36, 75, 82] }],
  [/^CB-ENC/, "Enclosure", { cost: 240_000, unit: [260, 95, 220] }],
  [/^WD-SW/, "Switch", { cost: 28_000, unit: [50, 40, 45] }],
  [/^WD-(SK|SIS)/, "Socket outlet", { cost: 52_000, unit: [86, 45, 86] }],
  [/^WD-(TV|LAN)/, "TV and data outlet", { cost: 65_000, unit: [50, 40, 45] }],
  [/^WD-(PL|BC)/, "Plate and cover", { cost: 14_000, unit: [120, 12, 70] }],
  [/^WD-BX/, "Mounting box", { cost: 9_000, unit: [105, 45, 65] }],
  [/^WR-CV/, "CV power cable", { cost: 690_000, unit: [180, 80, 180] }],
  [/^WR-VCMD/, "VCmd flexible cord", { cost: 560_000, unit: [180, 80, 180] }],
];

export function subcategoryOf(code: string) {
  return SUBCATEGORIES.find(([pattern]) => pattern.test(code))?.[1] ?? "Accessory";
}

/** The sources name these two brands and no others. */
export const brandOf = (family: string) => (family === "WIRE" ? "CADIVI" : "Schneider Electric");

/** EAN-13 with the 200 prefix, which is reserved for in-house numbering: never a manufacturer barcode. */
export function demoBarcode(index: number) {
  const body = `200${String(index).padStart(9, "0")}`;
  const sum = [...body].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

export function demoAttributes(code: string, unitsPerPallet: number) {
  const match = SUBCATEGORIES.find(([pattern]) => pattern.test(code));
  const { cost, unit } = match?.[2] ?? { cost: 20_000, unit: [50, 50, 50] as [number, number, number] };
  // A small spread so that sizes within one subcategory do not all cost the same.
  const spread = 1 + ([...code].reduce((a, c) => a + c.charCodeAt(0), 0) % 30) / 100;
  const unitCostVnd = Math.round((cost * spread) / 500) * 500;
  return {
    unitCostVnd,
    sellingPriceVnd: Math.round((unitCostVnd * 1.25) / 500) * 500,
    lengthMm: unit[0],
    widthMm: unit[1],
    heightMm: unit[2],
    safetyStockQty: Math.round(unitsPerPallet * 0.25),
    minQty: Math.round(unitsPerPallet * 0.5),
    reorderPointQty: Math.round(unitsPerPallet * 0.75),
  };
}

/** Cartons a carton-flow lane holds. Lane depth is not dimensioned in the sources (assumption). */
export const laneCartons = (skuCode: string) => (skuCode === "CB-ENC-08" ? 5 : /CB-ENC-(18|24|36)/.test(skuCode) ? 2 : 3);

export function replenishmentRule(pickType: string) {
  if (pickType === "PALLET_FACE") return "Refill the pallet face from reserve at or below its minimum";
  if (pickType === "CARTON_FLOW") return "Refill a lane when one carton is left, loading from behind";
  return "Picked from reserve inside the wire cage; no separate pick face";
}

export function storageRestrictions(p: PalletProfile & { fragile: boolean; maxLevel: number }) {
  return [
    p.family === "WIRE" ? "Wire cage only (rack rows R01–R06)" : "Outside the wire cage",
    `Reserve level 1–${p.maxLevel} for a full pallet`,
    ...(p.fragile ? ["Fragile: not on level 5"] : []),
  ];
}
