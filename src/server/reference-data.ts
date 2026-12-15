/** Design benchmarks and the working shift schedule, copied from the knowledge base with their evidence. */
import type { EvidenceStatus } from "../generated/prisma/enums";

const p = (key: string, label: string, value: string, unit: string, status: EvidenceStatus, source: string) => ({
  key,
  label,
  value,
  unit,
  status,
  source,
});

export const DESIGN_PARAMETERS = [
  p("reserve.positions", "Reserve pallet positions", "1440", "positions", "CONFIRMED", "A2 p.5"),
  p("reserve.maxOccupancy", "Planned maximum occupancy", "85", "%", "CONFIRMED", "A2 p.5"),
  p("reserve.maxPositionWeight", "Maximum load per position", "1000", "kg", "CONFIRMED", "A2 p.5"),
  p("reserve.peakDemand", "Q4 peak positions needed", "643", "positions", "CALCULATED", "A2 p.5 (based on M2 v9, not supplied)"),
  p("reserve.averageStock", "Average stock", "310", "pallets", "CALCULATED", "A2 p.5"),
  p("pick.cartonLanes", "Carton-flow lanes in use", "147", "lanes", "CALCULATED", "A2 p.7; PL §4"),
  p("demand.orders", "Store orders per day", "200", "orders", "ASSUMPTION", "TF sl.18"),
  p("demand.lines", "Order lines per day (Q4 5,200)", "4000", "lines", "ASSUMPTION", "TF sl.18"),
  p("demand.peakFactor", "Q4 peak factor", "1.3", "×", "ASSUMPTION", "TF sl.18; knowledge base P11"),
  p("labour.direct", "Direct staff (Q4 18)", "14", "people", "CONFIRMED", "TF sl.18"),
  p("labour.pickers", "Pickers (Q4 13)", "10", "people", "ASSUMPTION", "TF sl.18; accepted 13 Dec 2026"),
  p("inbound.unloadRate", "Unloading rate per door", "18", "pallets/hour", "ASSUMPTION", "TF sl.17"),
  p("inbound.slot", "Dock appointment slot", "90", "minutes", "CONFIRMED", "A2 p.4"),
  p("outbound.doorTrigger", "Outbound dock utilisation trigger", "80", "%", "CONFIRMED", "A2 p.21"),
  p("kpi.pickAccuracy", "Pick accuracy target (minimum)", "99.9", "%", "CONFIRMED", "A2 p.19"),
  p("kpi.inventoryAccuracy", "Inventory accuracy target (minimum)", "99.5", "%", "CONFIRMED", "A2 p.19"),
];

export { SCHEDULE_BLOCKS } from "../domain/control";
