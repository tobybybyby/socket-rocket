/** Documented capacities (knowledge base §2, §5, §7, §10). Design figures, not surveyed ones. */
export const RESERVE_POSITIONS = 1440;
export const EXPANSION = [
  { phase: "Phase 1 (built)", positions: 1440, built: true },
  { phase: "Phase 2", positions: 1728, built: false },
  { phase: "Phase 3", positions: 2112, built: false },
] as const;
export const PLANNING_PALLETS = { average: 310, peak: 643 };
export const INBOUND_STAGING = 21;
export const OUTBOUND_STAGING = 32;
export const PICK_FACES = 7;
export const CARTON_FLOW_LANES = 162;
export const CARTON_FLOW_ALLOCATED = 147;
export const AREAS = [
  ["Total site", 9800],
  ["Main warehouse", 2860],
  ["Left annex", 525],
  ["Operational area", 3385],
  ["Reserve storage", 1690],
  ["Quarantine", 20],
  ["Vendor-return (RTV)", 90],
] as const;

export const expansion = (inventoryPallets: number) => EXPANSION.map((e) => ({ ...e, utilisation: (inventoryPallets / e.positions) * 100, headroom: e.positions - inventoryPallets }));

/** A2 p.9: about 33.6 outbound pallets a day in Q4, a staging peak of about 11, and loading 3.2 h on a standard day (TF sl.20). */
export const OUTBOUND_PALLETS_Q4 = 33.6;
export const STAGING_PEAK_Q4 = 11;
export const LOADING_HOURS_STANDARD = 3.2;
export const OUTBOUND_TRUCKS_PER_DAY = 18;
