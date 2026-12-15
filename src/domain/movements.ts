/** Movement types, their endpoints and the permission each one needs. */
import type { Permission } from "./rbac";
import { RuleViolation } from "./errors";

/**
 * Receipts of the generated 30-day history. No ASN or pallet record was ever made for them, so reports
 * call them legacy receipts instead of inventing documents or timestamps.
 */
export const LEGACY_RECEIPT = "DEMO_ASN";

export type MovementKind =
  | "RECEIPT" | "PUTAWAY" | "TRANSFER" | "REPLENISHMENT" | "PICK" | "PACK" | "STAGE" | "LOAD" | "SHIP"
  | "KIT_CONSUME" | "KIT_PRODUCE" | "CUSTOMER_RETURN" | "SUPPLIER_RETURN" | "STATUS_CHANGE" | "ADJUSTMENT" | "REVERSAL";

export const MOVEMENT_PERMISSION: Record<MovementKind, Permission> = {
  RECEIPT: "inventory.receive",
  PUTAWAY: "inventory.putaway",
  TRANSFER: "inventory.move",
  REPLENISHMENT: "inventory.replenish",
  PICK: "inventory.pick",
  PACK: "inventory.pack",
  STAGE: "inventory.stage",
  LOAD: "inventory.ship",
  SHIP: "inventory.ship",
  KIT_CONSUME: "inventory.pack",
  KIT_PRODUCE: "inventory.pack",
  CUSTOMER_RETURN: "inventory.return",
  SUPPLIER_RETURN: "inventory.return",
  STATUS_CHANGE: "inventory.hold",
  ADJUSTMENT: "inventory.adjust",
  REVERSAL: "inventory.reverse",
};

/** Virtual locations stand for the world outside the warehouse, so every movement has two ends. */
export const VIRTUAL = { SUPPLIER: "V-SUPPLIER", CUSTOMER: "V-CUSTOMER", ADJUSTMENT: "V-ADJUSTMENT", KIT: "V-KIT" } as const;

const REASON_REQUIRED: MovementKind[] = ["ADJUSTMENT", "STATUS_CHANGE", "SUPPLIER_RETURN", "CUSTOMER_RETURN", "REVERSAL"];

export interface MovementShape {
  type: MovementKind;
  quantity: number;
  fromCode: string;
  toCode: string;
  fromStatus: string | null;
  toStatus: string | null;
  reason?: string | null;
  /** Relabelling stock in place is a change: the licence plate differs. */
  lpnId?: number | null;
  toLpnId?: number | null;
}

const virtualCodes: string[] = Object.values(VIRTUAL);
export const isVirtual = (code: string) => virtualCodes.includes(code);

export function validateShape(m: MovementShape): void {
  if (!Number.isInteger(m.quantity) || m.quantity <= 0) {
    throw new RuleViolation("QUANTITY", "Quantity must be a whole number greater than zero.");
  }
  if (REASON_REQUIRED.includes(m.type) && !m.reason?.trim()) {
    throw new RuleViolation("REASON_REQUIRED", `A reason is required for ${m.type}.`);
  }
  if (isVirtual(m.fromCode) !== (m.fromStatus === null) || isVirtual(m.toCode) !== (m.toStatus === null)) {
    throw new RuleViolation("STATUS", "Physical locations need a stock status; virtual locations have none.");
  }
  if (isVirtual(m.fromCode) && isVirtual(m.toCode)) {
    throw new RuleViolation("ENDPOINTS", "A movement cannot be virtual at both ends.");
  }
  if (m.fromCode === m.toCode && m.fromStatus === m.toStatus && (m.lpnId ?? null) === (m.toLpnId ?? null)) {
    throw new RuleViolation("NO_CHANGE", "Source and destination are identical.");
  }
  if (m.type === "REVERSAL") return;

  const allowedFrom: Partial<Record<MovementKind, string>> = {
    RECEIPT: VIRTUAL.SUPPLIER,
    KIT_PRODUCE: VIRTUAL.KIT,
    CUSTOMER_RETURN: VIRTUAL.CUSTOMER,
  };
  const allowedTo: Partial<Record<MovementKind, string>> = { SHIP: VIRTUAL.CUSTOMER, SUPPLIER_RETURN: VIRTUAL.SUPPLIER, KIT_CONSUME: VIRTUAL.KIT };
  const requiredFrom = allowedFrom[m.type];
  const requiredTo = allowedTo[m.type];
  if (requiredFrom && m.fromCode !== requiredFrom) throw new RuleViolation("ENDPOINTS", `${m.type} must start at ${requiredFrom}.`);
  if (requiredTo && m.toCode !== requiredTo) throw new RuleViolation("ENDPOINTS", `${m.type} must end at ${requiredTo}.`);
  if (m.type === "ADJUSTMENT") {
    if (m.fromCode !== VIRTUAL.ADJUSTMENT && m.toCode !== VIRTUAL.ADJUSTMENT) {
      throw new RuleViolation("ENDPOINTS", "An adjustment must use the adjustment location.");
    }
    return;
  }
  if (!requiredFrom && isVirtual(m.fromCode)) throw new RuleViolation("ENDPOINTS", `${m.type} needs a physical source.`);
  if (!requiredTo && isVirtual(m.toCode)) throw new RuleViolation("ENDPOINTS", `${m.type} needs a physical destination.`);
  if (m.type === "PUTAWAY" && m.fromStatus !== "AWAITING_PUTAWAY" && m.fromStatus !== "IN_TRANSIT") {
    throw new RuleViolation("STATUS", `Stock in status ${m.fromStatus} cannot be put away. Quality inspection must release it first.`);
  }
  // Only a status change may release stock that has not passed inspection.
  if (m.type === "TRANSFER" && m.toStatus === "AVAILABLE" && (m.fromStatus === "HOLD" || m.fromStatus === "AWAITING_INSPECTION")) {
    throw new RuleViolation("STATUS", "Held or uninspected stock cannot be made available by a transfer.");
  }
  if ((m.type === "PICK" || m.type === "REPLENISHMENT") && m.fromStatus !== "AVAILABLE" && m.fromStatus !== "ALLOCATED") {
    throw new RuleViolation("STATUS", `Stock in status ${m.fromStatus} cannot be picked or replenished.`);
  }
}
