/** Capacity and status of a location, derived from what is stored in it. */
import { laneCartons } from "./catalog";

export const LOCATION_STATUSES = ["Empty", "Reserved", "Occupied", "Partially occupied", "Quarantined", "Blocked", "Under maintenance"] as const;
export type LocationStatus = (typeof LOCATION_STATUSES)[number];

/** Location types that hold at most one licence plate. */
export const ONE_PALLET_TYPES = ["RESERVE", "PICK_FACE", "INBOUND_STAGING", "OUTBOUND_STAGING"];

export interface LocationLike {
  type: string;
  blocked: boolean;
  maintenance: boolean;
  assignedSku?: { code: string; unitsPerCarton: number } | null;
}

export interface HeldStock {
  status: string;
  quantity: number;
  lpnId: number | null;
  sku: { unitWeightKg: number; unitsPerPallet: number };
}

/** Pallets for one-pallet places, cartons for lanes, null where no source states a capacity. */
export function capacityOf(location: LocationLike): { amount: number; unit: "pallet" | "cartons" } | null {
  if (ONE_PALLET_TYPES.includes(location.type)) return { amount: 1, unit: "pallet" };
  if (location.type === "CARTON_LANE" && location.assignedSku) {
    return { amount: laneCartons(location.assignedSku.code), unit: "cartons" };
  }
  return null;
}

export function occupancyOf(location: LocationLike, held: HeldStock[]) {
  const capacity = capacityOf(location);
  const units = held.reduce((sum, b) => sum + b.quantity, 0);
  const loadKg = held.reduce((sum, b) => sum + b.quantity * b.sku.unitWeightKg, 0);
  const used = !capacity
    ? null
    : capacity.unit === "cartons"
      ? Math.ceil(units / location.assignedSku!.unitsPerCarton)
      : units > 0
        ? 1
        : 0;
  return { capacity, units, loadKg, used, remaining: capacity && used !== null ? Math.max(0, capacity.amount - used) : null };
}

export function statusOf(location: LocationLike, held: HeldStock[], reserved = false): LocationStatus {
  if (location.blocked) return location.maintenance ? "Under maintenance" : "Blocked";
  if (held.length === 0) return reserved ? "Reserved" : "Empty";
  if (location.type === "QUARANTINE" || held.some((b) => b.status === "HOLD")) return "Quarantined";
  const { capacity, used, units } = occupancyOf(location, held);
  if (capacity?.unit === "cartons" && used! < capacity.amount) return "Partially occupied";
  // A pallet position with less than a full pallet on it.
  if (capacity?.unit === "pallet" && units < held[0].sku.unitsPerPallet) return "Partially occupied";
  return "Occupied";
}
