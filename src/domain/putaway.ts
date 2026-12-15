/** Reserve put-away rules (BUSINESS_RULES.md section 4; A2 p.5, TF sl.17, knowledge base P6). */
import { RuleViolation } from "./errors";

export const PUTAWAY_LIMITS = {
  maxPositionKg: 1000,
  heavyKg: 930, // at or above: levels 1-2
  mediumKg: 600, // at or above: levels 1-4
} as const;

export interface PalletProfile {
  skuCode: string;
  family: "WIRE" | "WIRING_DEVICE" | "PROTECTION";
  weightKg: number;
  fragile?: boolean;
}

export interface ReservePosition {
  code: string;
  level: number;
  caged: boolean;
}

/** Breakers are the only goods allowed on level 5 (heat tolerance 85 °C). */
export const isBreaker = (skuCode: string) => /^CB-(MCB|RCCB|RCBO)-/.test(skuCode);

export function maxLevelFor(p: PalletProfile): number {
  let max = isBreaker(p.skuCode) ? 5 : 4;
  if (p.fragile) max = Math.min(max, 4);
  if (p.weightKg >= PUTAWAY_LIMITS.mediumKg) max = Math.min(max, 4);
  if (p.weightKg >= PUTAWAY_LIMITS.heavyKg) max = Math.min(max, 2);
  return max;
}

export function checkPutaway(p: PalletProfile, position: ReservePosition): void {
  if (p.weightKg > PUTAWAY_LIMITS.maxPositionKg) {
    throw new RuleViolation("OVERWEIGHT", `${Math.round(p.weightKg)} kg exceeds the ${PUTAWAY_LIMITS.maxPositionKg} kg position limit.`);
  }
  if (p.family === "WIRE" && !position.caged) {
    throw new RuleViolation("CAGE", "Building wire is stored only in the locked wire cage (rows R01-R06).");
  }
  if (p.family !== "WIRE" && position.caged) {
    throw new RuleViolation("CAGE", "The wire cage is reserved for building wire.");
  }
  const max = maxLevelFor(p);
  if (position.level > max) {
    throw new RuleViolation("LEVEL", `${p.skuCode} may be stored up to level ${max}; ${position.code} is level ${position.level}.`);
  }
}
