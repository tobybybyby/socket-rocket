/** State shared by the 2D plan and the 3D scene, so a selection means the same thing in both. */
import { handling, type Handling } from "@/domain/motion";
import { AISLES, routeBetween, flowOfMove, FLOW_COLOUR, pathLength, type LayerKey, type LocationState, type MoveState, type Point, type TwinSnapshot } from "@/domain/twin";
import { anchorOf, DOCKS, RESERVE, zoneByCode } from "@/domain/spatial";
import type { ValidationReport } from "@/server/twin/validation";

export type Selection =
  | { kind: "location" | "face" | "zone" | "equipment" | "vehicle" | "worker" | "carton" | "exception" | "staged"; id: string }
  | null;

export type Level = "site" | "warehouse" | "rack";
export type Quality = "low" | "balanced" | "high";

export const PRESETS = {
  site: { label: "Entire site", target: [0, 0], distance: 118, polar: 0.85, azimuth: 0, level: "site" },
  top: { label: "Top-down", target: [-4, 12], distance: 82, polar: 0.02, azimuth: 0, level: "warehouse" },
  front: { label: "Front perspective", target: [-4, 6], distance: 75, polar: 1.15, azimuth: 0, level: "warehouse" },
  warehouse: { label: "Warehouse interior", target: [-5, 14], distance: 54, polar: 0.7, azimuth: 0, level: "warehouse" },
  inbound: { label: "Inbound", target: [16, -2], distance: 36, polar: 0.85, azimuth: 0.25, level: "warehouse" },
  reserve: { label: "Reserve", target: [-6, 28], distance: 50, polar: 0.75, azimuth: -0.3, level: "warehouse" },
  picking: { label: "Forward picking", target: [-9, 8], distance: 30, polar: 0.8, azimuth: 0, level: "warehouse" },
  packing: { label: "Packing and VAS", target: [-2, 2], distance: 26, polar: 0.8, azimuth: 0, level: "warehouse" },
  outbound: { label: "Outbound", target: [-27, -1], distance: 34, polar: 0.85, azimuth: -0.25, level: "warehouse" },
  returns: { label: "Returns and vendor return", target: [4, 10], distance: 72, polar: 0.6, azimuth: 0, level: "warehouse" },
} as const;
export type PresetKey = keyof typeof PRESETS;

export interface CameraRequest {
  target: [number, number];
  distance: number;
  polar: number;
  azimuth: number;
  /** Changes on every request so the same view can be asked for again. */
  n: number;
}

export const HEAT_LAYERS: LayerKey[] = ["condition", "abc", "ageing", "picking", "replenishment", "counting", "reverse", "bottlenecks", "exceptions", "processing", "waiting", "utilisation", "capacity"];

export interface Mover {
  id: number;
  path: Point[];
  colour: string;
  born: number;
  duration: number;
  label: string;
  from: string;
  to: string;
  /** A whole pallet: a machine picks it up, carries it and sets it down. */
  handling?: Handling;
  model?: "forklift" | "palletJack";
}

/** Destinations whose pallet is still on its way, and machines that are busy showing it. */
export interface Transit {
  hidden: Set<string>;
  busy: { forklift: number; palletJack: number };
}
export const NO_TRANSIT: Transit = { hidden: new Set(), busy: { forklift: 0, palletJack: 0 } };

/** One clock for every animation: pausing it freezes movement in both views. */
export interface AnimClock {
  t: number;
  speed: number;
  paused: boolean;
}

/** A movement is drawn only between two places the ledger recorded. */
export function moverFor(move: MoveState, born: number, snapshot?: TwinSnapshot): Mover | null {
  // Goods received from a supplier come off the vehicle at its door.
  const docked = snapshot?.vehicles.find((v) => v.direction !== "outbound" && v.dock);
  const from = move.type === "RECEIPT" && !anchorOf(move.from) && docked ? `DOCK-${docked.dock}` : move.from;
  const path = routeBetween(from, move.to);
  if (!path || from === move.to) return null;
  const base: Mover = {
    id: move.id, path, born, from, to: move.to,
    colour: FLOW_COLOUR[flowOfMove(move.type)],
    // Walking or driving pace of about 2 m/s, kept between 3 and 14 seconds on screen.
    duration: Math.min(14, Math.max(3, pathLength(path) / 6)),
    label: `${move.lpn ?? move.sku} · ${move.quantity} ${move.uom}`,
  };
  const a = anchorOf(from)!;
  const b = anchorOf(move.to)!;
  const bulk = (zone: string) => ["RESERVE", "CAGE", "INBOUND", "OUTBOUND", "RETURNS"].includes(zone);
  if (!move.lpn || !(bulk(a.zone) || bulk(b.zone))) return base;
  const racked = [a, b].some((x) => x.zone === "RESERVE" || x.zone === "CAGE");
  const model = racked ? "forklift" as const : "palletJack" as const;
  // Ground moves are the electric pallet trucks', which the model parks as its dock stackers.
  const home = snapshot?.equipment.find((e) => e.model === (racked ? "forklift" : "stacker"))?.at ?? { x: 12.5, y: 12.5 };
  const job = handling(a, b, home);
  return { ...base, handling: job, model, duration: job.duration };
}

/** Two machines of a kind work at once; further moves wait, and very late ones are not drawn. */
export function schedule(old: Mover[], fresh: Mover[], now: number): Mover[] {
  const out = old.filter((m) => now < m.born + m.duration * 1.25);
  for (const m of fresh) {
    if (!m.handling) {
      out.push(m);
      continue;
    }
    const ends = out.filter((x) => x.model === m.model).map((x) => x.born + x.duration).sort((a, b) => b - a);
    const born = Math.max(m.born, ends[1] ?? 0);
    if (born - now < 45) out.push({ ...m, born });
  }
  return out.slice(-16);
}

export function transitAt(movers: Mover[], t: number): Transit {
  const hidden = new Set<string>();
  const busy = { forklift: 0, palletJack: 0 };
  for (const m of movers) {
    if (!m.handling) continue;
    if (t < m.born + m.handling.placedAt) hidden.add(m.to);
    if (t >= m.born && t <= m.born + m.duration) busy[m.model!]++;
  }
  return { hidden, busy };
}

export function presetFor(selection: Selection, snapshot: TwinSnapshot | null): Omit<CameraRequest, "n"> | null {
  if (!selection) return null;
  const look = (x: number, y: number, distance: number, polar = 0.85, azimuth = 0) => ({ target: [x, y] as [number, number], distance, polar, azimuth });
  if (selection.kind === "face") {
    const x = RESERVE.faceX[Number(selection.id.slice(1)) - 1];
    // Seen from the aisle side of the face.
    const aisle = AISLES.reduce((best, a) => (Math.abs(a - x) < Math.abs(best - x) ? a : best));
    return look(x, (RESERVE.y0 + RESERVE.y1) / 2, 22, 1.2, aisle > x ? Math.PI / 2 : -Math.PI / 2);
  }
  if (selection.kind === "zone") {
    const z = zoneByCode(selection.id);
    return z ? look((z.x0 + z.x1) / 2, (z.y0 + z.y1) / 2, Math.max(18, Math.max(z.x1 - z.x0, z.y1 - z.y0) * 1.3)) : null;
  }
  if (selection.kind === "location") {
    const a = anchorOf(selection.id);
    return a ? look(a.x, a.y, a.zone === "RESERVE" || a.zone === "CAGE" ? 18 : 14) : null;
  }
  if (selection.kind === "equipment") {
    const e = snapshot?.equipment.find((x) => x.code === selection.id);
    return e ? look(e.at.x, e.at.y, 16) : null;
  }
  if (selection.kind === "vehicle") {
    const v = snapshot?.vehicles.find((x) => x.id === selection.id);
    const dock = DOCKS.find((d) => d.code === v?.dock);
    return dock ? look(dock.x, dock.truckY, 30) : look(0, -20, 45);
  }
  if (selection.kind === "exception") {
    const e = snapshot?.exceptions.find((x) => x.id === selection.id);
    return e?.location ? presetFor({ kind: "location", id: e.location }, snapshot) : e?.zone ? presetFor({ kind: "zone", id: e.zone }, snapshot) : null;
  }
  if (selection.kind === "staged") return presetFor({ kind: "location", id: selection.id }, snapshot);
  return null;
}

export const stockMap = (locations: LocationState[]) => new Map(locations.map((l) => [l.code, l]));

/** The rack face the rack view is about, if the selection names one. */
export const focusedFace = (s: Selection) => (s?.kind === "face" ? s.id : s?.kind === "location" && /^R\d\d-/.test(s.id) ? s.id.slice(0, 3) : null);

/** Spatial Validation Mode: the report and which of its overlays are drawn. */
export interface ValidationView {
  report: ValidationReport;
  anchors: boolean;
  volumes: boolean;
  zones: boolean;
  paths: boolean;
  ids: boolean;
}

/** What is drawn besides the building itself. */
export const VIEW_TOGGLES = {
  labels: "Labels", inventory: "Inventory", workers: "Workers", equipment: "Equipment", flow: "Material flow", zones: "Zone boundaries",
  isolate: "Isolate selected zone", walls: "Walls", offices: "Offices", parked: "Parked vehicles", landscape: "Landscaping", roof: "Roof outline, 10 m",
} as const;
export type ViewToggle = keyof typeof VIEW_TOGGLES;
export type Show = Record<ViewToggle, boolean>;
export const DEFAULT_SHOW: Show = { labels: true, inventory: true, workers: true, equipment: true, flow: false, zones: false, isolate: false, walls: true, offices: true, parked: true, landscape: true, roof: false };

export interface SceneProps {
  show: Show;
  /** Locations passing the layer's filters; others are greyed. Null when nothing is filtered by location. */
  match: Set<string> | null;
  validation: ValidationView | null;
  snapshot: TwinSnapshot;
  stock: Map<string, LocationState>;
  layer: LayerKey;
  level: Level;
  selection: Selection;
  onSelect: (s: Selection) => void;
  highlight: string[];
  movers: Mover[];
  transit: Transit;
  /** Changes when the data source changes or is reset, so nothing animates across the jump. */
  epoch: number;
  clock: React.RefObject<AnimClock>;
  animating: boolean;
  labels: boolean;
  walls: boolean;
  roof: boolean;
  quality: Quality;
  camera: CameraRequest;
  /** Rack view: levels shown and how far they are pulled apart. */
  levelShown: number | null;
  exploded: boolean;
}

/** A request that answers even when the server cannot be reached, so callers handle one kind of failure. */
export const ask = (url: string, init?: RequestInit) =>
  fetch(url, init).catch(() => new Response("The server cannot be reached.", { status: 503 }));
