/**
 * What the digital twin shows: the snapshot shapes, the map layers and their colours, and the
 * travel network. Pure functions, so 2D, 3D and tests agree.
 */
import { anchorOf, CONVEYOR_PATH, DOCKS, FACE_X, GATES, LAYOUT, RESERVE } from "./spatial";

export type TwinMode = "recorded" | "demo" | "replay";

export interface LocationState {
  code: string;
  type: string;
  pieces: number;
  coils: number;
  skus: string[];
  lpns: string[];
  lots: string[];
  statuses: string[];
  held: boolean;
  damaged: boolean;
  returned: boolean;
  abc: "A" | "B" | "C" | null;
  ageDays: number | null;
  allocated: number;
  reserved: boolean;
  blocked: boolean;
  maintenance: boolean;
  counting: "planned" | "active" | "disputed" | "completed" | null;
  picks: number;
  cartons: number | null;
  min: number | null;
  max: number | null;
  replen: "healthy" | "approaching" | "below" | "pending" | "emergency" | null;
}

export interface EquipmentState {
  code: string;
  name: string;
  type: string;
  status: string;
  at: { x: number; y: number };
  model: "forklift" | "stacker" | "palletJack" | null;
  assigned: string | null;
  task: string | null;
  battery: number | null;
  zone: string | null;
}

export interface WorkerState {
  code: string;
  label: string;
  role: string;
  task: string;
  location: string | null;
  zone: string;
  since: string | null;
  lpn: string | null;
  equipment: string | null;
  status: string;
  /** When the task record last changed. */
  updated: string | null;
}

/** A quarantine hold, return or vendor claim that is still open. */
export interface ReverseRecord {
  id: string;
  kind: string;
  reference: string;
  party: string | null;
  status: string;
  condition: "damaged" | "held" | "returned";
  ageDays: number;
  quantity: number | null;
  /** Only where the records say which location holds it. */
  location: string | null;
  reason: string | null;
  lastMovement: string | null;
  href: string;
}

export interface RtvState {
  areaM2: number;
  usedM2: number;
  utilisationPct: number;
  suppliers: { name: string; pallets: number; palletEquivalents: number; oldestDays: number | null; ready: boolean; collection: string | null }[];
}

export interface VehicleState {
  id: string;
  direction: "inbound" | "outbound" | "return";
  plate: string;
  dock: string | null;
  state: string;
  reference: string;
  party: string | null;
  arrivedAt: string | null;
  dockedAt: string | null;
  done: number;
  total: number;
  href: string;
  loadingKg: number | null;
}

export interface CartonState {
  code: string;
  order: string;
  customer: string;
  wave: string | null;
  status: string;
  zones: string[];
  done: number;
  total: number;
  destination: string | null;
  customerCode: string;
  /** Carton-flow stations this carton visits, in belt order; confirmed ones are done. */
  stops: { rack: number; code: string; quantity: number; done: boolean }[];
}

export interface ExceptionState {
  id: string;
  severity: "critical" | "high" | "warning";
  title: string;
  entity: string;
  zone: string | null;
  location: string | null;
  href: string;
}

export interface MoveState {
  id: number;
  type: string;
  at: string;
  from: string;
  to: string;
  lpn: string | null;
  sku: string;
  quantity: number;
  uom: string;
}

export interface StagedState {
  position: string;
  unit: string;
  kind: string;
  shipment: string | null;
  order: string | null;
  route: string | null;
  cartons: number;
  kg: number;
  ready: boolean;
}

export interface ZoneState {
  code: string;
  openTasks: number;
  waiting: number;
  oldestMinutes: number | null;
}

export interface TwinSnapshot {
  /** Set on the screen when an analytics layer is shown. */
  zoneMetrics?: ZoneMetrics;
  generatedAt: string;
  clock: string;
  mode: TwinMode;
  modeLabel: string;
  engine: "inbound" | "outbound" | "control" | "day" | null;
  highWater: number;
  locations: LocationState[];
  equipment: EquipmentState[];
  workers: WorkerState[];
  /** Everyone on shift, with a task or not; only those with a task have a place in the model. */
  roster: WorkerState[];
  /** Product code to product family. */
  products: Record<string, string>;
  reverse: ReverseRecord[];
  rtv: RtvState | null;
  workforce: { planned: number; onShift: number; active: number };
  vehicles: VehicleState[];
  cartons: CartonState[];
  conveyor: { available: boolean; note: string | null };
  staged: StagedState[];
  exceptions: ExceptionState[];
  zones: ZoneState[];
  moves: MoveState[];
  kpi: {
    reserveOccupied: number;
    reserveTotal: number;
    inboundDocks: number;
    outboundDocks: number;
    workers: number;
    equipment: number;
    orderProgressPct: number | null;
    critical: number;
  };
}

export const EMPTY_LOCATION = (code: string): LocationState => ({
  code, type: "", pieces: 0, coils: 0, skus: [], lpns: [], lots: [], statuses: [], held: false, damaged: false, returned: false,
  abc: null, ageDays: null, allocated: 0, reserved: false, blocked: false, maintenance: false, counting: null, picks: 0, cartons: null, min: null, max: null, replen: null,
});

export const occupied = (l: LocationState) => l.pieces + l.coils > 0;

export const AGE_BANDS = [
  { max: 7, label: "0–7 days", colour: "#2e9e5b" },
  { max: 14, label: "8–14 days", colour: "#8bbf3f" },
  { max: 30, label: "15–30 days", colour: "#e8b931" },
  { max: 60, label: "31–60 days", colour: "#e07b24" },
  { max: Infinity, label: "Over 60 days", colour: "#c0392b" },
];
export const ageBand = (days: number) => AGE_BANDS.find((b) => days <= b.max)!;

export const LAYERS = {
  live: { label: "Live operations", unit: "stock and activity now" },
  occupancy: { label: "Storage occupancy", unit: "positions" },
  condition: { label: "Inventory condition", unit: "stock status" },
  abc: { label: "Operational ABC", unit: "velocity class" },
  ageing: { label: "Inventory ageing", unit: "days since receipt" },
  picking: { label: "Picking heatmap", unit: "completed pick transactions" },
  replenishment: { label: "Replenishment", unit: "cartons against minimum" },
  workforce: { label: "Workforce", unit: "people on active tasks" },
  equipment: { label: "Equipment", unit: "status" },
  flow: { label: "Material flow", unit: "routes" },
  bottlenecks: { label: "Bottlenecks", unit: "open tasks and waiting time" },
  exceptions: { label: "Exceptions", unit: "open exceptions" },
  counting: { label: "Cycle counting", unit: "count lines" },
  reverse: { label: "Reverse logistics", unit: "returns, quarantine and vendor returns" },
  processing: { label: "Processing time", unit: "analytics: average minutes per task" },
  waiting: { label: "Waiting time", unit: "analytics: average wait before work starts" },
  utilisation: { label: "Equipment utilisation", unit: "analytics: trucks working in the zone" },
  capacity: { label: "Capacity utilisation", unit: "analytics: each area against its own limit" },
} as const;
export type LayerKey = keyof typeof LAYERS;
export const ANALYTIC_LAYERS = ["processing", "waiting", "utilisation", "capacity"] as const;
export type AnalyticLayer = (typeof ANALYTIC_LAYERS)[number];
export const isAnalytic = (layer: string): layer is AnalyticLayer => (ANALYTIC_LAYERS as readonly string[]).includes(layer);
export interface ZoneValue { code: string; value: number; text: string; colour: string; href: string }
export type ZoneMetrics = { source: string } & Record<AnalyticLayer, ZoneValue[]>;

export interface Paint {
  colour: string;
  label: string;
}

const paint = (colour: string, label: string): Paint => ({ colour, label });

export const LEGENDS: Record<LayerKey, Paint[]> = {
  processing: [{ colour: "#4c9f70", label: "Shortest" }, { colour: "#e8b931", label: "Above 30% of longest" }, { colour: "#e07b24", label: "Above 60%" }, { colour: "#c0392b", label: "Above 85%" }],
  waiting: [{ colour: "#4c9f70", label: "Shortest" }, { colour: "#e8b931", label: "Above 30% of longest" }, { colour: "#e07b24", label: "Above 60%" }, { colour: "#c0392b", label: "Above 85%" }],
  utilisation: [{ colour: "#4c9f70", label: "Lowest" }, { colour: "#e8b931", label: "Above 30% of highest" }, { colour: "#e07b24", label: "Above 60%" }, { colour: "#c0392b", label: "Above 85%" }],
  capacity: [{ colour: "#4c9f70", label: "Under 30% full" }, { colour: "#e8b931", label: "30–60%" }, { colour: "#e07b24", label: "60–85%" }, { colour: "#c0392b", label: "Over 85%" }],
  live: [paint("#d9b77c", "Stock"), paint("#2563eb", "Allocated"), paint("#c0392b", "Held"), paint("#64748b", "Blocked")],
  occupancy: [paint("#d9b77c", "Occupied"), paint("#2563eb", "Occupied and allocated"), paint("#7c3aed", "Reserved, empty"), paint("#c0392b", "Held"), paint("#475569", "Blocked"), paint("#94a3b8", "Unavailable (maintenance)")],
  condition: [paint("#2e9e5b", "Available"), paint("#2563eb", "Allocated"), paint("#e8b931", "Pending put-away"), paint("#e07b24", "Quarantined"), paint("#c0392b", "Damaged"), paint("#7c3aed", "Returned")],
  abc: [paint("#1d4ed8", "Class A"), paint("#38bdf8", "Class B"), paint("#a5b4c6", "Class C"), paint("#ffffff", "Unclassified")],
  ageing: AGE_BANDS.map((b) => paint(b.colour, b.label)),
  picking: [paint("#fde68a", "Few picks"), paint("#f59e0b", "More"), paint("#b91c1c", "Most")],
  replenishment: [paint("#2e9e5b", "Healthy"), paint("#e8b931", "Approaching minimum"), paint("#e07b24", "Below minimum"), paint("#2563eb", "Refill pending"), paint("#c0392b", "Emergency")],
  workforce: [paint("#0d9488", "Working or travelling"), paint("#e8b931", "Assigned or waiting")],
  equipment: [paint("#2e9e5b", "Available"), paint("#2563eb", "Assigned or operating"), paint("#e8b931", "Charging or waiting"), paint("#c0392b", "Fault"), paint("#7c3aed", "Maintenance"), paint("#64748b", "Offline")],
  flow: [paint("#2563eb", "Inbound and put-away"), paint("#e07b24", "Replenishment"), paint("#16a34a", "Picking"), paint("#7c3aed", "Packing and VAS"), paint("#dc2626", "Outbound"), paint("#64748b", "Returns and RTV")],
  bottlenecks: [paint("#86efac", "No queue"), paint("#f59e0b", "Queue"), paint("#b91c1c", "Long queue or waiting over 1 h")],
  exceptions: [paint("#e8b931", "Warning"), paint("#e07b24", "High"), paint("#c0392b", "Critical")],
  counting: [paint("#e8b931", "Planned"), paint("#2563eb", "Active"), paint("#c0392b", "Disputed"), paint("#2e9e5b", "Completed")],
  reverse: [paint("#e07b24", "Quarantined or damaged"), paint("#7c3aed", "Returned"), paint("#64748b", "Awaiting vendor return")],
};

/** Colour of a stored unit on a layer; null when the layer has nothing to say about it. */
export function paintOf(layer: LayerKey, l: LocationState, maxPicks = 0): Paint | null {
  const legend = LEGENDS[layer];
  const full = occupied(l);
  switch (layer) {
    case "live":
    case "occupancy":
      if (l.maintenance) return layer === "occupancy" ? legend[5] : legend[3];
      if (l.blocked) return layer === "occupancy" ? legend[4] : legend[3];
      if (l.held) return layer === "occupancy" ? legend[3] : legend[2];
      if (!full) return layer === "occupancy" && l.reserved ? legend[2] : null;
      return l.allocated > 0 ? legend[1] : legend[0];
    case "condition":
      if (!full) return null;
      if (l.damaged) return legend[4];
      if (l.held) return legend[3];
      if (l.returned) return legend[5];
      if (l.statuses.includes("AWAITING_PUTAWAY") || l.statuses.includes("AWAITING_INSPECTION")) return legend[2];
      return l.allocated > 0 ? legend[1] : legend[0];
    case "abc":
      return full ? legend[l.abc === "A" ? 0 : l.abc === "B" ? 1 : l.abc === "C" ? 2 : 3] : null;
    case "ageing":
      return full && l.ageDays !== null ? { colour: ageBand(l.ageDays).colour, label: ageBand(l.ageDays).label } : null;
    case "picking": {
      if (!l.picks || !maxPicks) return null;
      const share = l.picks / maxPicks;
      return { colour: legend[share > 0.66 ? 2 : share > 0.33 ? 1 : 0].colour, label: `${l.picks} picks` };
    }
    case "replenishment":
      return l.replen ? legend[["healthy", "approaching", "below", "pending", "emergency"].indexOf(l.replen)] : null;
    case "counting":
      return l.counting ? legend[["planned", "active", "disputed", "completed"].indexOf(l.counting)] : null;
    case "reverse":
      if (l.type === "RTV" && full) return legend[2];
      if (l.returned && full) return legend[1];
      return (l.held || l.damaged) && full ? legend[0] : null;
    default:
      return null;
  }
}

/** Why a layer shows nothing, so an empty map is never mistaken for a quiet warehouse. */
export function layerNotice(layer: LayerKey, s: TwinSnapshot): string | null {
  const any = (f: (l: LocationState) => boolean) => s.locations.some(f);
  if (layer === "picking" && !any((l) => l.picks > 0)) return "Insufficient data: no completed pick transactions in the selected period.";
  if (layer === "replenishment" && !any((l) => l.replen !== null)) return "No pick location has a product assigned.";
  if (layer === "counting" && !any((l) => l.counting !== null)) return "No cycle count is planned or recorded.";
  if (layer === "workforce" && !s.workers.length) return "Nobody has an active task, so no one is shown.";
  if (layer === "exceptions" && !s.exceptions.length) return "No open exceptions.";
  if (layer === "bottlenecks" && !s.zones.some((z) => z.openTasks + z.waiting)) return "No open tasks or waiting stock to measure.";
  if (layer === "reverse" && !any((l) => l.held || l.returned || l.type === "RTV")) return "Nothing is in quarantine, return or vendor-return stock.";
  return null;
}

export const equipmentColour = (status: string) =>
  status === "Fault" ? "#c0392b" : status === "Maintenance" ? "#7c3aed" : status === "Offline" ? "#64748b"
    : status === "Charging" || status === "Idle" || status === "Paused" ? "#e8b931" : status === "Available" ? "#2e9e5b" : "#2563eb";

export const queueColour = (z: ZoneState) =>
  (z.oldestMinutes ?? 0) > 60 || z.openTasks + z.waiting > 10 ? "#b91c1c" : z.openTasks + z.waiting > 0 ? "#f59e0b" : "#86efac";

/* Travel network. Vehicles and people move along aisles, never straight through racks or walls. */

export type Point = { x: number; y: number };

const AXIS_Y = LAYOUT.axisY;
const FRONT_Y = -2.4;
const YARD_Y = -20;

/**
 * Aisle centre lines between facing rack faces (R01–R02, R03–R04 …). The first and last face stand
 * against the fence or wall, so there is no aisle outside them.
 */
export const AISLES: number[] = FACE_X.slice(1).flatMap((x, i) => (x - FACE_X[i] > 3 ? [(x + FACE_X[i]) / 2] : []));

/** Ways through the front area: passages clear of the pick line and the conveyor. */
const PASSAGES = [-36, 12.5, 26.5];

interface Graph {
  nodes: Point[];
  edges: Map<number, { to: number; d: number }[]>;
}

const graph: Graph = (() => {
  const nodes: Point[] = [];
  const edges = new Map<number, { to: number; d: number }[]>();
  const index = new Map<string, number>();
  const node = (x: number, y: number) => {
    const key = `${x.toFixed(2)},${y.toFixed(2)}`;
    let i = index.get(key);
    if (i === undefined) index.set(key, (i = nodes.push({ x, y }) - 1));
    return i;
  };
  const link = (a: number, b: number) => {
    const d = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
    (edges.get(a) ?? edges.set(a, []).get(a)!).push({ to: b, d });
    (edges.get(b) ?? edges.set(b, []).get(b)!).push({ to: a, d });
  };
  const chain = (points: number[]) => points.slice(1).forEach((p, i) => link(points[i], p));
  const axisXs = [...new Set([...AISLES, ...PASSAGES])].sort((a, b) => a - b);
  chain(axisXs.map((x) => node(x, AXIS_Y)));
  for (const x of AISLES) chain([node(x, AXIS_Y), node(x, RESERVE.y1 + 0.6)]);
  const frontXs = [...new Set([-44, ...PASSAGES, -31.5, -27.8, -24.1, 16.55, 20.8])].sort((a, b) => a - b);
  chain(frontXs.map((x) => node(x, FRONT_Y)));
  for (const x of PASSAGES) chain([node(x, AXIS_Y), node(x, FRONT_Y)]);
  chain([node(-44, AXIS_Y), node(-44, FRONT_Y)]);
  link(node(-44, AXIS_Y), node(PASSAGES[0], AXIS_Y));
  for (const d of DOCKS) {
    const door = node(d.x, FRONT_Y);
    if (!frontXs.includes(d.x)) link(door, node(PASSAGES[d.x < 0 ? 0 : 1], FRONT_Y));
    chain([door, node(d.x, -5), node(d.x, d.truckY), node(d.x, YARD_Y)]);
  }
  const yardXs = [...new Set([...DOCKS.map((d) => d.x), GATES.G2.x, GATES.G3.x])].sort((a, b) => a - b);
  chain(yardXs.map((x) => node(x, YARD_Y)));
  for (const g of [GATES.G2, GATES.G3]) link(node(g.x, YARD_Y), node(g.x, g.y));
  return { nodes, edges };
})();

/** Every drivable segment of the network, for drawing it. */
export const NETWORK: [Point, Point][] = [...graph.edges].flatMap(([from, list]) => list.filter((e) => e.to > from).map((e): [Point, Point] => [graph.nodes[from], graph.nodes[e.to]]));

/** Where someone stands to reach a location: in the aisle beside a rack face, in front of anything else. */
export function accessPoint(code: string): Point | null {
  const a = anchorOf(code);
  if (!a) return null;
  if (a.zone === "RESERVE" || a.zone === "CAGE") {
    const aisle = AISLES.reduce((best, x) => (Math.abs(x - a.x) < Math.abs(best - a.x) ? x : best));
    return { x: aisle, y: a.y };
  }
  if (a.zone === "PICK") return { x: a.x, y: LAYOUT.walkwayY + 0.4 };
  if (a.zone === "WING") return { x: -44, y: a.y };
  return { x: a.x, y: a.y };
}

function join(point: Point): number {
  // The nearest network node reachable without crossing the rack block sideways.
  let best = 0;
  let bestScore = Infinity;
  const inRacks = point.y > RESERVE.y0 - 1;
  graph.nodes.forEach((n, i) => {
    if (inRacks && Math.abs(n.x - point.x) > 0.6) return;
    const score = Math.hypot(n.x - point.x, n.y - point.y);
    if (score < bestScore) [best, bestScore] = [i, score];
  });
  return best;
}

/** Shortest path on the network (Dijkstra), from one point to another. */
export function route(from: Point, to: Point): Point[] {
  const start = join(from);
  const end = join(to);
  const dist = new Array<number>(graph.nodes.length).fill(Infinity);
  const prev = new Array<number>(graph.nodes.length).fill(-1);
  const todo = new Set(graph.nodes.keys());
  dist[start] = 0;
  while (todo.size) {
    let at = -1;
    for (const i of todo) if (at < 0 || dist[i] < dist[at]) at = i;
    todo.delete(at);
    if (at === end || dist[at] === Infinity) break;
    for (const e of graph.edges.get(at) ?? []) {
      if (dist[at] + e.d < dist[e.to]) {
        dist[e.to] = dist[at] + e.d;
        prev[e.to] = at;
      }
    }
  }
  const path: Point[] = [];
  for (let i = end; i >= 0; i = prev[i]) path.unshift(graph.nodes[i]);
  return [from, ...path, to];
}

export function routeBetween(fromCode: string, toCode: string): Point[] | null {
  const a = accessPoint(fromCode);
  const b = accessPoint(toCode);
  // Goods from a supplier or to a customer have no place in the building at that end.
  return a && b ? route(a, b) : null;
}

export const pathLength = (p: Point[]) => p.slice(1).reduce((n, q, i) => n + Math.hypot(q.x - p[i].x, q.y - p[i].y), 0);

/** Position and heading a fraction of the way along a path. */
export function along(path: Point[], t: number): Point & { heading: number } {
  let left = Math.min(1, Math.max(0, t)) * pathLength(path);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= d && d > 0) return { x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d, heading: Math.atan2(b.y - a.y, b.x - a.x) };
    left -= d;
  }
  const last = path[path.length - 1];
  return { ...last, heading: 0 };
}

export type FlowKey = "inbound" | "replenishment" | "picking" | "packing" | "outbound" | "returns";

export const flowOfMove = (type: string): FlowKey =>
  type === "REPLENISHMENT" ? "replenishment" : type === "PICK" ? "picking" : type === "PACK" || type.startsWith("KIT") ? "packing"
    : ["STAGE", "LOAD", "SHIP"].includes(type) ? "outbound" : type.includes("RETURN") ? "returns" : "inbound";

export const FLOW_COLOUR: Record<FlowKey, string> = { inbound: "#2563eb", replenishment: "#e07b24", picking: "#16a34a", packing: "#7c3aed", outbound: "#dc2626", returns: "#64748b" };

/** Representative routes of each process, drawn by the material-flow layer. */
export const FLOW_ROUTES: { flow: FlowKey; label: string; points: Point[] }[] = [
  { flow: "inbound", label: "Gate 2 to dock I1", points: [GATES.G2, { x: GATES.G2.x, y: YARD_Y }, { x: DOCKS.find((d) => d.code === "I1")!.x, y: YARD_Y }, { x: DOCKS.find((d) => d.code === "I1")!.x, y: -5 }] },
  { flow: "inbound", label: "Staging to reserve", points: routeBetween("IN-S4-1", "R10-S04-L01-P01")! },
  { flow: "replenishment", label: "Reserve to pick face", points: routeBetween("R08-S03-L01-P01", "PF-04")! },
  { flow: "picking", label: "Pick line to packing", points: CONVEYOR_PATH },
  { flow: "packing", label: "Packing to outbound staging", points: routeBetween("PACK-1", "OUT-S5-1")! },
  { flow: "outbound", label: "Staging to Gate 3", points: [...routeBetween("OUT-S4-1", "DOCK-O2")!, { x: DOCKS.find((d) => d.code === "O2")!.x, y: YARD_Y }, { x: GATES.G3.x, y: YARD_Y }, GATES.G3] },
  { flow: "returns", label: "Return dock to quarantine and vendor return", points: [...routeBetween("DOCK-I3", "QUAR-01")!, ...route(accessPoint("QUAR-01")!, accessPoint("RTV-01")!).slice(1)] },
];
