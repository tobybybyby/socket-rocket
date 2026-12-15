/**
 * Automated checks of the spatial model: every database location against the racks, zones and
 * drive routes. Used by Spatial Validation Mode and by the report the tests write.
 */
import { anchorOf, CONVEYOR_PATH, faceCodes, FLOW_RACKS, LAYOUT, RACK_FACES, RESERVE, ZONES, type Anchor, type Confidence } from "./spatial";
import { accessPoint, route, type Point } from "./twin";

export type MappingStatus = Confidence | "invalid" | "unmapped";

export interface Rect {
  name: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface Check {
  id: string;
  label: string;
  result: "pass" | "fail" | "warn";
  detail: string;
  /** Location codes or route names the check is about, first fifty. */
  items: string[];
}

export interface Validation {
  checks: Check[];
  status: Map<string, MappingStatus>;
  issues: Map<string, string[]>;
  counts: Record<MappingStatus, number>;
  routes: { name: string; points: Point[]; crosses: string[] }[];
}

export interface Subject {
  code: string;
  type: string;
  /** Licence plates recorded there, for the duplicate-assignment check. */
  lpns?: string[];
}

/** Places that hold goods in motion or mark a door or a whole area, not one slot. */
const HOLDING = new Set(["PL-CONV", "PICK-RUN"]);

export const AISLE_MINIMUM = 4.5;

/** The pallet-face row, the flow racks, the conveyor, the reserve racks and the cage fences. */
export function structures(): Rect[] {
  const half = RESERVE.faceWidth / 2;
  const out: Rect[] = RACK_FACES.map((f) => ({ name: `rack ${f.face}`, x0: f.x - half, x1: f.x + half, y0: RESERVE.y0, y1: RESERVE.y1 }));
  for (const r of FLOW_RACKS) out.push({ name: `flow rack ${r.code}`, x0: r.x0, x1: r.x1, y0: LAYOUT.flow.y - 0.45, y1: LAYOUT.flow.y + 0.45 });
  out.push({ name: "pallet faces", x0: LAYOUT.faces.x0, x1: LAYOUT.faces.x1, y0: LAYOUT.faces.y - 1.1, y1: LAYOUT.faces.y + 1.1 });
  CONVEYOR_PATH.slice(1).forEach((b, i) => {
    const a = CONVEYOR_PATH[i];
    out.push({ name: "conveyor", x0: Math.min(a.x, b.x) - 0.45, x1: Math.max(a.x, b.x) + 0.45, y0: Math.min(a.y, b.y) - 0.45, y1: Math.max(a.y, b.y) + 0.45 });
  });
  // Fences as the model draws them: two sides and a front that stops at the door.
  out.push({ name: "cage front fence", x0: -35.6, x1: -22.3, y0: LAYOUT.cageFrontY - 0.05, y1: LAYOUT.cageFrontY + 0.05 });
  out.push({ name: "cage side fence", x0: -15.6, x1: -15.45, y0: LAYOUT.cageFrontY, y1: 39.4 });
  return out;
}

const inside = (p: Point, r: Rect) => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1;
const meets = (a: Rect, b: Rect) => a.x0 < b.x1 - 1e-6 && a.x1 > b.x0 + 1e-6 && a.y0 < b.y1 - 1e-6 && a.y1 > b.y0 + 1e-6;
const footprint = (a: Anchor): Rect => ({ name: a.code, x0: a.x - a.w / 2, x1: a.x + a.w / 2, y0: a.y - a.d / 2, y1: a.y + a.d / 2 });

/** Which fixed structures a path's centre line runs through. */
export function crossings(points: Point[], fixed = structures()): string[] {
  const hit = new Set<string>();
  points.slice(1).forEach((b, i) => {
    const a = points[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.1));
    for (let s = 0; s <= steps; s++) {
      const p = { x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps };
      for (const r of fixed) if (inside(p, r)) hit.add(r.name);
    }
  });
  return [...hit];
}

export function validateSpatial(subjects: Subject[]): Validation {
  const issues = new Map<string, string[]>();
  const flag = (code: string, what: string) => issues.set(code, [...(issues.get(code) ?? []), what]);
  const checks: Check[] = [];
  const check = (id: string, label: string, items: string[], ok: string, bad: string, soft = false) => {
    checks.push({ id, label, result: items.length ? (soft ? "warn" : "fail") : "pass", detail: items.length ? `${items.length} ${bad}` : ok, items: items.slice(0, 50) });
  };
  const mapped: { s: Subject; a: Anchor }[] = [];
  const unmapped: string[] = [];
  for (const s of subjects) {
    const a = anchorOf(s.code);
    if (a) mapped.push({ s, a });
    else unmapped.push(s.code);
  }
  const reserve = mapped.filter((m) => m.s.type === "RESERVE");

  const ids = new Set(subjects.filter((s) => s.type === "RESERVE").map((s) => s.code));
  checks.push({ id: "ids", label: "1,440 unique reserve location ids", result: ids.size === 1440 && reserve.length === 1440 ? "pass" : "fail", detail: `${ids.size} unique ids, ${reserve.length} records placed`, items: [] });
  const faces = RACK_FACES.filter((f) => faceCodes(f.face).filter((c) => ids.has(c)).length !== 80).map((f) => f.face);
  check("faces", "80 positions on every rack face", faces, "18 faces × 80", "faces with another count");
  check("anchors", "Every location has an anchor or is listed unresolved", unmapped, `${mapped.length} anchored, none unresolved`, "without an anchor", true);

  // Overlap: each pair on the same height whose footprints intersect.
  const overlaps: string[] = [];
  const solid = mapped.filter((m) => !HOLDING.has(m.s.code) && m.s.type !== "DOCK").sort((p, q) => p.a.x - p.a.w / 2 - (q.a.x - q.a.w / 2));
  for (let i = 0; i < solid.length; i++) {
    const { a } = solid[i];
    const f = footprint(a);
    for (let j = i + 1; j < solid.length; j++) {
      const b = solid[j].a;
      if (b.x - b.w / 2 >= f.x1) break;
      if (a.h < b.h + b.t - 1e-6 && b.h < a.h + a.t - 1e-6 && meets(f, footprint(b))) {
        overlaps.push(`${a.code} / ${b.code}`);
        flag(a.code, `overlaps ${b.code}`);
        flag(b.code, `overlaps ${a.code}`);
      }
    }
  }
  check("overlap", "No two positions overlap", overlaps, `${solid.length} volumes checked in pairs`, "overlapping pairs");

  const levels = new Set<number>(RESERVE.levelZ);
  const offLevel = reserve.filter((m) => !levels.has(m.a.h)).map((m) => m.s.code);
  offLevel.forEach((c) => flag(c, "not on a rack level"));
  check("levels", "Reserve pallets sit on one of the five rack levels", offLevel, `levels at ${RESERVE.levelZ.join(", ")} m`, "off level");

  const heights = new Set<number>([0, 1, ...LAYOUT.flow.heights, ...RESERVE.levelZ]);
  const floating = mapped.filter((m) => !heights.has(m.a.h)).map((m) => m.s.code);
  floating.forEach((c) => flag(c, "floating"));
  check("floating", "Nothing floats: floor, belt, flow-rack level or rack level", floating, "every base height is a support", "unsupported");

  const fixed = structures();
  const racks = fixed.filter((r) => r.name.startsWith("rack "));
  const penetrating = mapped.filter(({ s, a }) => {
    if (s.type === "RESERVE") return a.w > RESERVE.faceWidth + 1e-6 || a.y - a.d / 2 < RESERVE.y0 - 1e-6 || a.y + a.d / 2 > RESERVE.y1 + 1e-6;
    return racks.some((r) => meets(footprint(a), r));
  }).map((m) => m.s.code);
  penetrating.forEach((c) => flag(c, "cuts into a rack"));
  check("penetration", "No pallet or floor position cuts through a rack", penetrating, "all inside their bay or clear of the racks", "cutting into a rack");

  const outside: string[] = [];
  const staging: string[] = [];
  for (const { s, a } of mapped) {
    if (s.type === "DOCK" || HOLDING.has(s.code)) continue;
    const z = ZONES.find((x) => x.code === a.zone)!;
    if (a.x < z.x0 || a.x > z.x1 || a.y < z.y0 || a.y > z.y1) outside.push(s.code);
    if (/STAGING|QUARANTINE/.test(s.type)) {
      const f = footprint(a);
      if (f.x0 < z.x0 - 1e-6 || f.x1 > z.x1 + 1e-6 || f.y0 < z.y0 - 1e-6 || f.y1 > z.y1 + 1e-6) staging.push(s.code);
    }
  }
  outside.forEach((c) => flag(c, "outside its zone"));
  staging.forEach((c) => flag(c, "staging footprint crosses the zone boundary"));
  check("zones", "Objects lie inside their zones", outside, "centres inside", "outside their zone");
  check("staging", "Staging positions lie wholly within their boundaries", staging, "inbound, outbound and quarantine footprints inside", "crossing a boundary");

  // Drive routes from the forklift spine to every place a truck must reach.
  const routes: Validation["routes"] = [];
  const home = { x: 12.5, y: LAYOUT.axisY };
  const seen = new Set<string>();
  for (const { s } of mapped) {
    const to = accessPoint(s.code);
    if (!to || HOLDING.has(s.code) || s.code.startsWith("CF")) continue;
    const key = `${to.x.toFixed(1)}|${to.y.toFixed(0)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // The last steps onto the position itself are not travel.
    const points = route(home, to).slice(0, -1);
    routes.push({ name: s.code, points, crosses: crossings(points, fixed.filter((r) => r.name !== "pallet faces")) });
  }
  const blocked = routes.filter((r) => r.crosses.length);
  check("paths", "Equipment routes stay clear of racks, conveyor and fences", blocked.map((r) => `${r.name}: ${r.crosses.join(", ")}`),
    `${routes.length} routes clear`, `of ${routes.length} routes cross a fixed structure`);

  const aisle = +(LAYOUT.rackFrontY - LAYOUT.walkwayY).toFixed(2);
  checks.push({ id: "aisle", label: `Forklift spine at least ${AISLE_MINIMUM} m`, result: aisle >= AISLE_MINIMUM ? "pass" : "fail", detail: `${aisle} m between the refill walkway and the rack fronts; ${+(LAYOUT.cageFrontY - LAYOUT.walkwayY).toFixed(2)} m at the cage fence`, items: [] });

  const unselectable = mapped.filter((m) => m.a.w <= 0 || m.a.d <= 0 || m.a.t <= 0).map((m) => m.s.code);
  check("selectable", "Operational locations can be selected", unselectable, "every anchor has a clickable volume", "without a volume");

  const places = new Map<string, string[]>();
  for (const { s, a } of mapped) {
    const key = `${a.x.toFixed(2)}|${a.y.toFixed(2)}|${a.h}`;
    places.set(key, [...(places.get(key) ?? []), s.code]);
  }
  const shared = [...places.values()].filter((c) => c.length > 1).map((c) => c.join(" = "));
  check("duplicate-anchors", "No two locations share an anchor", shared, "all anchors distinct", "shared anchors");
  const doubled = reserve.filter((m) => (m.s.lpns?.length ?? 0) > 1).map((m) => `${m.s.code}: ${m.s.lpns!.join(", ")}`);
  check("duplicate-pallets", "One pallet per reserve position", doubled, "no position holds two licence plates", "positions with more than one pallet", true);

  const status = new Map<string, MappingStatus>();
  const counts: Record<MappingStatus, number> = { confirmed: 0, geometry: 0, rule: 0, provisional: 0, invalid: 0, unmapped: 0 };
  for (const code of unmapped) status.set(code, "unmapped");
  for (const { s, a } of mapped) status.set(s.code, issues.has(s.code) ? "invalid" : a.confidence);
  for (const v of status.values()) counts[v]++;

  return { checks, status, issues, counts, routes };
}
