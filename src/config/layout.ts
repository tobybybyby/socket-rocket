/**
 * Phase 1 floor plan in metres. Origin: front-left corner of the 65 × 44 m warehouse,
 * x to the right (towards inbound), y towards the back. Site x = warehouse x + 19.
 * Measured from the to-scale posters in A2 (PDF pages 22-37, about ±0.2 m) and checked
 * against the written dimensions. See WAREHOUSE_CONFIGURATION.md.
 */
export interface ZoneSpec {
  code: string;
  name: string;
  x: number;
  y: number;
  width: number;
  depth: number;
  source: string;
}

const z = (code: string, name: string, x: number, y: number, width: number, depth: number, source: string): ZoneSpec => ({
  code,
  name,
  x,
  y,
  width,
  depth,
  source,
});

export const ZONES: ZoneSpec[] = [
  z("RESERVE", "Reserve racking", 0, 18, 65, 26, "A2 p.5, poster II"),
  z("AXIS", "Forklift axis", 0, 13.5, 65, 4.5, "A2 p.7-8, poster III"),
  z("PICK", "Pick strip", 0, 10, 65, 3.5, "A2 p.7, poster III"),
  z("INBOUND", "Inbound area", 45, 0, 20, 10, "A2 p.4, poster I"),
  z("QUARANTINE", "Quarantine and returns", 61, 0, 4, 5, "A2 p.4, poster I"),
  z("PACK", "Packing", 37, 2, 8, 8, "A2 p.10, poster V"),
  z("KIT", "Kitting (value-added service)", 25, 2, 12, 8, "A2 p.10, poster V"),
  z("KITBUF", "Kit buffer and overflow staging", 15, 2, 10, 8, "A2 p.10, poster V"),
  z("OUTBOUND", "Outbound area", 0, 0, 15, 10, "A2 p.9, poster IV"),
  z("WING", "Left wing: flexible storage and RTV", -15, 9, 15, 35, "A2 p.12, poster VI"),
  z("CHARGING", "Forklift charging", -15, 3, 15, 6, "A2 p.14"),
];

/** Racks: 18 faces in 10 blocks, 1.1 m deep, separated by 4.5 m aisles. */
export const RACK = {
  bays: 8,
  bayLength: 2.8,
  levels: 5,
  positionsPerBay: 2,
  faceDepth: 1.1,
  startY: 20.1,
  beamHeights: [0, 1.5, 3, 4.5, 6],
};

export interface RackRow {
  row: string;
  x: number;
  allocation: "WIRE" | "WIRING_DEVICE" | "PROTECTION" | "SPARE";
}

export const RACK_ROWS: RackRow[] = Array.from({ length: 18 }, (_, i) => {
  const n = i + 1;
  // Faces D1 to D18 in A2 are numbered R01 to R18 here. R01 and R18 stand alone; the rest are back-to-back pairs.
  const block = Math.floor(n / 2);
  const x = n === 1 ? 0 : 5.6 + 6.7 * (block - 1) + (n % 2) * RACK.faceDepth;
  const allocation = n <= 6 ? "WIRE" : n <= 10 ? "WIRING_DEVICE" : n <= 16 ? "PROTECTION" : "SPARE";
  return { row: `R${String(n).padStart(2, "0")}`, x: Math.round(x * 10) / 10, allocation };
});

export const PICK_STRIP = {
  faces: { count: 7, x: 10, width: 1.3, y: 12, depth: 1.3 },
  cartonFlow: { bays: 9, lanesPerLevel: 6, levels: 3, x: 19.1, bayWidth: 2.44, y: 12, depth: 1.3, lanesInUse: 147 },
};

export const DOCKS = [
  { code: "I1", x: 49, role: "Inbound" },
  { code: "I2", x: 53, role: "Inbound" },
  { code: "I3", x: 57, role: "Returns and spare" },
  { code: "O1", x: 3.5, role: "Outbound" },
  { code: "O2", x: 7.5, role: "Outbound" },
  { code: "O3", x: 11.5, role: "Outbound" },
];
