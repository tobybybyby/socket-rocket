/**
 * Ranks reserve positions for one pallet. Mandatory rules remove positions first; preferences
 * only order what is left, so no amount of travel saving can break a rule.
 */
import { RACK, RACK_ROWS } from "../config/layout";
import { ACCESS_NOTE, accessUnverified } from "./access";
import { checkPutaway, maxLevelFor, type PalletProfile } from "./putaway";

export interface Position {
  code: string;
  rackRow: string;
  bay: number;
  level: number;
  position: number;
  caged: boolean;
  blocked: boolean;
  maintenance: boolean;
  occupied: boolean;
  reserved: boolean;
}

export interface Candidate extends Position {
  score: number;
  /** Null where equipment access is not verified. */
  distanceM: number | null;
  reasons: string[];
}

/** Provisional estimate: along the one-way aisle from inbound staging, then into the rack aisle. */
export function distanceEstimate(rackRow: string, bay: number) {
  const x = RACK_ROWS.find((r) => r.row === rackRow)!.x;
  const stagingX = 50;
  const stagingY = 5;
  const axisY = 15.75;
  const bayY = RACK.startY + (bay - 0.5) * RACK.bayLength;
  return Math.round(Math.abs(stagingX - x) + (axisY - stagingY) + (bayY - axisY));
}

const TARGET = { A: { bays: [1, 2], level: 2 }, B: { bays: [3, 5], level: 3 }, C: { bays: [6, 8], level: 5 } } as const;

export function recommend(
  pallet: PalletProfile & { velocity: "A" | "B" | "C"; rowsWithSku: string[] },
  positions: Position[],
  limit = 3,
): Candidate[] {
  if (!(pallet.weightKg > 0)) return [];
  const maxLevel = maxLevelFor(pallet);
  const target = TARGET[pallet.velocity];
  const level = Math.min(target.level, maxLevel);
  const eligible = positions.filter((p) => {
    if (p.occupied || p.reserved || p.blocked || p.maintenance) return false;
    try {
      checkPutaway(pallet, p);
      return true;
    } catch {
      return false;
    }
  });
  return eligible
    .map((p) => {
      const allocation = RACK_ROWS.find((r) => r.row === p.rackRow)!.allocation;
      const bayGap = p.bay < target.bays[0] ? target.bays[0] - p.bay : p.bay > target.bays[1] ? p.bay - target.bays[1] : 0;
      const levelGap = Math.abs(p.level - level);
      const familyRow = allocation === pallet.family;
      const sameSku = pallet.rowsWithSku.includes(p.rackRow);
      const distanceM = accessUnverified(p.rackRow) ? null : distanceEstimate(p.rackRow, p.bay);
      // Wire leaves from the outbound (left) side; other goods are kept towards the inbound side.
      const doorSide = pallet.family === "WIRE" ? RACK_ROWS.find((r) => r.row === p.rackRow)!.x : 65 - RACK_ROWS.find((r) => r.row === p.rackRow)!.x;
      // Caged faces are ranked without travel: the cage gates are unconfirmed. Only wire goes there,
      // so a caged position is never compared with an open one.
      const travel = p.caged ? 0 : (distanceM ?? 0) * 0.2 + doorSide * 0.05;
      const score = 100 - (familyRow ? 0 : 30) - bayGap * 6 - levelGap * 8 - travel + (sameSku ? 5 : 0);
      const reasons = [
        familyRow ? "Rack face set aside for this product family" : "Spare or other-family face",
        bayGap === 0 ? `Section suits velocity class ${pallet.velocity}` : `${bayGap} section(s) from the class ${pallet.velocity} area`,
        levelGap === 0 ? `Preferred level ${level}` : `Level ${p.level}; level ${level} preferred`,
        `Within level limit ${maxLevel} for ${Math.round(pallet.weightKg)} kg`,
      ];
      if (p.caged) reasons.push("Inside the locked wire cage", "Travel distance not used to rank cage faces");
      if (distanceM === null) reasons.push(ACCESS_NOTE);
      if (sameSku) reasons.push("Same SKU already on this face");
      return { ...p, score: Math.round(score * 10) / 10, distanceM, reasons };
    })
    // Between equal scores, a face whose access is not in doubt comes first.
    .sort((a, b) => b.score - a.score || Number(a.distanceM === null) - Number(b.distanceM === null) || a.code.localeCompare(b.code))
    .slice(0, limit);
}
