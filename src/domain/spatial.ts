/**
 * Where every warehouse record sits in space. One model, shared by the 2D plan, the 3D scene,
 * routing and tests.
 *
 * Coordinates are metres in the Blender model's own frame: origin at the site centre, x to the
 * right (towards inbound), y towards the back wall, h up. Three.js uses (x, h, -y).
 * Positions measured from the model come from spatial-measured.json, written by
 * scripts/blender/export_warehouse.py. See docs/digital-twin/SPATIAL_MAPPING.md.
 */
import annex from "../config/annex-cells.json";
import measured from "./spatial-measured.json";

/**
 * How a position is known.
 * confirmed: the model object and the documented item identify each other;
 * geometry: measured from model geometry, but which record it stands for is a convention;
 * rule: calculated inside a modelled area by a stated rule;
 * provisional: no source says where it is.
 */
export type Confidence = "confirmed" | "geometry" | "rule" | "provisional";
export const CONFIDENCE: Record<Confidence, { label: string; colour: string }> = {
  confirmed: { label: "Confirmed", colour: "#16a34a" },
  geometry: { label: "Geometry-derived", colour: "#2563eb" },
  rule: { label: "Rule-derived", colour: "#d97706" },
  provisional: { label: "Provisional", colour: "#c026d3" },
};

export interface Anchor {
  code: string;
  zone: string;
  x: number;
  y: number;
  h: number;
  /** Footprint across (x), deep (y) and height. */
  w: number;
  d: number;
  t: number;
  confidence: Confidence;
  source: string;
}

export interface Zone {
  code: string;
  name: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  confidence: Confidence;
}

export const MEASURED = measured;
export const RESERVE = measured.reserve;
export const LAYOUT = measured.layout;
export const SITE = { x0: -55, x1: 55, y0: -44.55, y1: 44.55 };

const zone = (code: string, name: string, x0: number, x1: number, y0: number, y1: number, confidence: Confidence = "rule"): Zone => ({ code, name, x0, x1, y0, y1, confidence });

export const ZONES: Zone[] = [
  zone("RESERVE", "Reserve storage", -35.3, 24.8, 14.8, 38.2, "geometry"),
  zone("CAGE", "Wire cage", -35.3, -15.3, 14.8, 38.2, "geometry"),
  zone("AXIS", "Forklift spine", -37, 27.8, 10.3, 14.8),
  zone("PICK", "Forward picking", -27.6, 10.6, 6.9, 10.3, "geometry"),
  zone("CONVEYOR", "Conveyor", -18.8, 10.6, -1.2, 7.4, "confirmed"),
  zone("PACK", "Packing", -10, 4, -0.6, 4),
  zone("KIT", "Kitting and VAS", 4.4, 9, -0.6, 5),
  zone("KITBUF", "Kit buffer", 0.1, 4.3, 0.6, 2.6, "provisional"),
  zone("OUTBOUND", "Outbound staging", -35.5, -19, -3.8, 6.4),
  zone("INBOUND", "Inbound staging and QC", 10.8, 22, -3.8, 5.8),
  zone("QUARANTINE", "Quarantine", 23.2, 28.2, 2, 7, "confirmed"),
  zone("RETURNS", "Returns receiving (I3)", 19.2, 24, -4.4, 0.4, "provisional"),
  zone("WING", "Left annex", -50, -35.5, 4.4, 39, "geometry"),
  zone("CHARGING", "Equipment charging", -50, -38.4, -1, 10.4, "geometry"),
  zone("YARD", "Truck yard", -30, 20, -30, -5.5),
  zone("GATE1", "Gate 1 staff and cars", 45, 54, -44.5, -38),
  zone("GATE2", "Gate 2 inbound", 17, 27, -44.5, -38),
  zone("GATE3", "Gate 3 outbound", -30, -21, -44.5, -38),
  zone("OFFICE", "Offices and staff facilities", 29, 49, -4.5, 8),
  zone("PARKING", "Parking", 29, 49, 9, 27),
];

export const zoneByCode = (code: string) => ZONES.find((z) => z.code === code);

/** x of the 18 rack faces, left to right: R01 to R18. */
export const FACE_X: number[] = RESERVE.faceX;
export const SLOT_PITCH = (RESERVE.y1 - RESERVE.y0) / RESERVE.slotsPerFace;

/** The nine carton-flow racks, each 2.44 m, as built in the corrected model. */
export const FLOW_RACKS = Array.from({ length: LAYOUT.flow.racks }, (_, i) => ({
  code: `CF${String(i + 1).padStart(2, "0")}`,
  x0: LAYOUT.flow.x0 + i * LAYOUT.flow.pitch,
  x1: LAYOUT.flow.x0 + (i + 1) * LAYOUT.flow.pitch,
}));

export interface Docks {
  code: string;
  x: number;
  truckY: number;
  confidence: Confidence;
}

export const DOCKS: Docks[] = [
  ...measured.truckOutbounds.map(([x, y], i) => ({ code: `O${i + 1}`, x, truckY: y, confidence: "confirmed" as const })),
  ...measured.truckInbounds.map(([x, y], i) => ({ code: `I${i + 1}`, x, truckY: y, confidence: "confirmed" as const })),
  // The model parks no vehicle at the third inbound door; its place is inferred from the documents (I1, I2, I3 4 m apart).
  { code: "I3", x: 20.8, truckY: -8, confidence: "provisional" },
];

export const GATES = { G1: { x: 49.3, y: -42 }, G2: { x: 21.7, y: -42 }, G3: { x: -25.5, y: -42 } };

/** Conveyor centre line: along the pick line, then down to packing. */
export const CONVEYOR_PATH = [
  { x: -18.4, y: 6.7 },
  { x: 9.8, y: 6.7 },
  { x: 9.8, y: -0.8 },
];
export const CONVEYOR_HEIGHT = 1;

const FLOW = LAYOUT.flow;
const FACES = LAYOUT.faces;

function annexCell(n: number) {
  // Fences of the annex cells, measured: y 10.5, 15.6, 24.4, 31.2, 39.
  const edges = [39, 31.2, 24.4, 15.6, 10.5];
  return { x0: -50, x1: -38.4, y1: edges[n - 1], y0: edges[n] };
}

const cache = new Map<string, Anchor | null>();

/** The place of a database location code, or null when it has no physical position (virtual ends). */
export function anchorOf(code: string): Anchor | null {
  let found = cache.get(code);
  if (found === undefined) cache.set(code, (found = compute(code)));
  return found;
}

function compute(code: string): Anchor | null {
  const make = (zoneCode: string, x: number, y: number, h: number, w: number, d: number, t: number, confidence: Confidence, source: string): Anchor => ({
    code, zone: zoneCode, x, y, h, w, d, t, confidence, source,
  });
  let m = /^R(\d\d)-S(\d\d)-L(\d\d)-P(\d\d)$/.exec(code);
  if (m) {
    const [face, bay, level, pos] = m.slice(1).map(Number);
    if (face < 1 || face > 18 || bay < 1 || bay > 8 || level < 1 || level > 5 || pos < 1 || pos > 2) return null;
    const slot = (bay - 1) * 2 + (pos - 1);
    return make(face <= 6 ? "CAGE" : "RESERVE", FACE_X[face - 1], RESERVE.y0 + (slot + 0.5) * SLOT_PITCH, RESERVE.levelZ[level - 1],
      RESERVE.faceWidth * 0.9, SLOT_PITCH * 0.92, Math.min(RESERVE.levelHeight * 0.95, 1.2), "geometry",
      "Face and level measured from the model; section 1 taken as nearest the axis (A-50)");
  }
  if ((m = /^PF-(\d\d)$/.exec(code))) {
    const i = Number(m[1]) - 1;
    const w = (FACES.x1 - FACES.x0) / 7;
    return i >= 0 && i < 7 ? make("PICK", FACES.x0 + (i + 0.5) * w, FACES.y, 0, w * 0.9, 2.2, 1.3, "rule", "Pallet-face row split into seven faces of 1.3 m") : null;
  }
  if ((m = /^CF(\d\d)-L(\d)-N(\d)$/.exec(code))) {
    const [bay, level, lane] = m.slice(1).map(Number);
    if (bay < 1 || bay > FLOW.racks || level < 1 || level > 3 || lane < 1 || lane > FLOW.lanes) return null;
    const laneWidth = FLOW.width / FLOW.lanes;
    return make("PICK", FLOW.x0 + (bay - 1) * FLOW.pitch + (FLOW.pitch - FLOW.width) / 2 + (lane - 0.5) * laneWidth, FLOW.y, FLOW.heights[level - 1],
      laneWidth * 0.85, 0.9, 0.55, "rule", "Carton-flow rack of the corrected model split into 6 lanes a level");
  }
  if ((m = /^IN-S(\d)-(\d)$/.exec(code))) {
    const [lane, pos] = m.slice(1).map(Number);
    return make("INBOUND", 11.5 + (lane - 1) * 1.5, 4.6 - (pos - 1) * 2.6, 0, 1.2, 2.3, 1.2, "rule", "Inbound staging area of the model, 7 lanes of 3");
  }
  if ((m = /^OUT-S(\d)-(\d)$/.exec(code))) {
    const [lane, pos] = m.slice(1).map(Number);
    return make("OUTBOUND", -34.4 + (lane - 1) * 1.95, 5.2 - (pos - 1) * 2.5, 0, 1.2, 2.2, 1.2, "rule", "Outbound staging area of the model, 8 lanes of 4");
  }
  if ((m = /^DOCK-([IO]\d)$/.exec(code))) {
    const dock = DOCKS.find((d) => d.code === m![1]);
    return dock ? make(dock.code.startsWith("O") ? "OUTBOUND" : dock.code === "I3" ? "RETURNS" : "INBOUND", dock.x, -4.2, 0, 3, 1, 3.5, dock.confidence, "Door in front of the model's parked vehicle") : null;
  }
  if (code === "QUAR-01") return make("QUARANTINE", 25.7, 4.5, 0, 4.6, 4.8, 0.1, "confirmed", "Red floor area of the model");
  if ((m = /^PACK-(\d)$/.exec(code))) return make("PACK", -8.5 + (Number(m[1]) - 1) * 6, 0.6, 0, 4.5, 1.6, 1, "geometry", "Long bench of the model");
  if ((m = /^KIT-(\d)$/.exec(code))) return make("KIT", 5.2 + (Number(m[1]) - 1) * 1.6, 2, 0, 1.3, 1.6, 1, "rule", "Bench beside the conveyor spur");
  if ((m = /^KB-(\d\d)$/.exec(code))) return make("KITBUF", 0.45 + (Number(m[1]) - 1) * 0.57, 1.6, 0, 0.5, 1.2, 1.4, "provisional", "Beside kitting on the outbound side; the model has no kit buffer shelving");
  if ((m = /^RT-(\d)$/.exec(code))) {
    const p = measured.forklifts.slice().sort((a, b) => b[0] - a[0])[Number(m[1]) - 1];
    return p ? make(p[0] < -38 ? "CHARGING" : "AXIS", p[0], p[1], 0, p[2], p[3], 2, "geometry", "Forklift parked in the model") : null;
  }
  if ((m = /^DROP-(\d)$/.exec(code))) return make("AXIS", Number(m[1]) === 1 ? -23 : -4, LAYOUT.walkwayY + 0.6, 0, 1.4, 1.4, 0.2, "rule", "Drop pocket behind the refill walkway");
  // Stock in motion is held in these two places by the records: on the conveyor and on a picker's run.
  if (code === "PL-CONV") return make("CONVEYOR", -4, 6.7, CONVEYOR_HEIGHT, 3, 0.9, 0.5, "confirmed", "Conveyor belt of the model");
  if (code === "PICK-RUN") return make("PICK", -13.6, LAYOUT.walkwayY - 0.5, 0, 1.2, 0.8, 0.5, "rule", "Picking trolley on the walkway behind the pick line");
  const cell = (annex.cells as Record<string, number>)[code];
  if (cell) {
    const c = annexCell(cell);
    const rtv = code === "RTV-01";
    // An area sharing its cell with vendor return takes the other half.
    const shared = !rtv && (annex.cells as Record<string, number>)["RTV-01"] === cell;
    return make("WING", (c.x0 + c.x1) / 2 + (rtv ? 2.5 : shared ? -2.5 : 0), (c.y0 + c.y1) / 2, 0, (c.x1 - c.x0) * (rtv || shared ? 0.4 : 0.9), (c.y1 - c.y0) * 0.85, 0.1, "provisional", "src/config/annex-cells.json");
  }
  return null;
}

/** Slots of one rack face, in elevation order, for rack views and tests. */
export function faceCodes(face: string) {
  const codes: string[] = [];
  for (let level = 1; level <= 5; level++) for (let bay = 1; bay <= 8; bay++) for (let pos = 1; pos <= 2; pos++) codes.push(`${face}-S0${bay}-L0${level}-P0${pos}`);
  return codes;
}

export const RACK_FACES = FACE_X.map((x, i) => ({ face: `R${String(i + 1).padStart(2, "0")}`, x }));
