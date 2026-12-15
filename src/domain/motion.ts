/**
 * How vehicles, trucks and pallets move between two recorded states. Everything here is
 * interpolation for the picture: the records say where something was and where it is, not the
 * path it took. Nothing in this file reads or writes a record.
 */
import { DOCKS, GATES, LAYOUT, type Anchor } from "./spatial";
import { accessPoint, route, type Point } from "./twin";

export interface Pose {
  x: number;
  y: number;
  /** Direction the cab (truck) or the forks (forklift) point, as a plan angle in radians. */
  yaw: number;
}

interface Leg {
  duration: number;
  at: (s: number) => Pose;
}

export interface Path {
  duration: number;
  at: (t: number) => Pose;
  /** Legs in order, with whether the vehicle drives backwards on each. */
  reverse: boolean[];
}

/** Starts and ends gently. */
export const ease = (s: number) => {
  const c = Math.min(1, Math.max(0, s));
  return c * c * (3 - 2 * c);
};

const length = (p: Point[]) => p.slice(1).reduce((n, q, i) => n + Math.hypot(q.x - p[i].x, q.y - p[i].y), 0);

function pointOn(points: Point[], metres: number): Point & { dir: number } {
  let left = metres;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d > 0 && (left <= d || i === points.length - 1)) {
      const k = Math.min(1, left / d);
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, dir: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    left -= d;
  }
  return { ...points[points.length - 1], dir: 0 };
}

/** A smooth bend from a to c, leaning towards b. */
const curve = (a: Point, b: Point, c: Point): Point[] =>
  Array.from({ length: 13 }, (_, i) => {
    const t = i / 12;
    return { x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * b.x + t * t * c.x, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * b.y + t * t * c.y };
  });

/** Joins straight points into a line whose corners are rounded over `r` metres. */
export function rounded(points: Point[], r = 4): Point[] {
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const toward = (p: Point) => {
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      const k = d ? Math.min(r, d / 2) / d : 0;
      return { x: b.x + (p.x - b.x) * k, y: b.y + (p.y - b.y) * k };
    };
    out.push(...curve(toward(a), b, toward(c)));
  }
  out.push(points[points.length - 1]);
  return out;
}

function drive(points: Point[], reverse: boolean, speed: number): Leg {
  const total = length(points);
  return {
    duration: Math.max(1, total / speed),
    at: (s) => {
      const p = pointOn(points, ease(s) * total);
      return { x: p.x, y: p.y, yaw: reverse ? p.dir + Math.PI : p.dir };
    },
  };
}

function chain(legs: Leg[], reverse: boolean[]): Path {
  const duration = legs.reduce((n, l) => n + l.duration, 0);
  return {
    duration,
    reverse,
    at: (t) => {
      let left = Math.min(duration, Math.max(0, t));
      for (const l of legs) {
        if (left <= l.duration) return l.at(left / l.duration);
        left -= l.duration;
      }
      return legs[legs.length - 1].at(1);
    },
  };
}

/* ---------------- trucks ---------------- */

export type Place = { kind: "gate" } | { kind: "wait"; slot: number } | { kind: "dock"; code: string };

/** Lane the trucks drive along, clear of the waiting row and the docks. */
export const LANE_Y = -34;
export const waitingSpot = (slot: number): Point => ({ x: -14 + (slot % 4) * 5.5, y: -22 });
/** A parked truck faces away from the building, towards the gates. */
export const PARKED = -Math.PI / 2;

export function placePose(place: Place, outbound: boolean): Pose {
  if (place.kind === "gate") {
    const g = outbound ? GATES.G3 : GATES.G2;
    return { x: g.x, y: g.y, yaw: Math.PI / 2 };
  }
  if (place.kind === "wait") return { ...waitingSpot(place.slot), yaw: PARKED };
  const d = DOCKS.find((x) => x.code === place.code)!;
  return { x: d.x, y: d.truckY, yaw: PARKED };
}

const TRUCK_SPEED = 6;

export function vehiclePath(from: Place, to: Place, outbound: boolean): Path {
  const gate = outbound ? GATES.G3 : GATES.G2;
  const a = placePose(from, outbound);
  const b = placePose(to, outbound);
  const legs: Leg[] = [];
  const reverse: boolean[] = [];
  const add = (points: Point[], back = false) => {
    legs.push(drive(points, back, back ? TRUCK_SPEED / 2 : TRUCK_SPEED));
    reverse.push(back);
  };

  // Out of where it stands, down to the lane.
  let here: Point;
  if (from.kind === "gate") here = { x: gate.x, y: gate.y };
  else here = a;

  if (to.kind === "gate") {
    add(rounded([here, { x: here.x, y: LANE_Y }, { x: gate.x, y: LANE_Y }, { x: gate.x, y: gate.y }]));
  } else if (to.kind === "wait") {
    add(rounded([here, { x: here.x, y: LANE_Y }, { x: b.x, y: LANE_Y }, b]));
  } else {
    // Pull past the door along the lane, then reverse round and straight onto the door.
    const comingFrom = here.x >= b.x ? -1 : 1;
    const past = { x: b.x + comingFrom * 7, y: LANE_Y };
    add(rounded([here, { x: here.x, y: LANE_Y }, past]));
    add([...curve(past, { x: b.x, y: LANE_Y }, { x: b.x, y: -19 }), { x: b.x, y: b.y }], true);
  }
  return chain(legs, reverse);
}

/* ---------------- pallet handling ---------------- */

export interface LoadPose {
  x: number;
  y: number;
  h: number;
}

export type Phase = "travel to pallet" | "lift forks" | "pick up" | "carry" | "raise to level" | "set down" | "withdraw" | "return";

export interface HandlingState {
  machine: Pose;
  forkHeight: number;
  /** Where the pallet is. It is in one place only: at the source, on the forks, or at the destination. */
  load: LoadPose;
  carrying: boolean;
  phase: Phase;
}

export interface Handling {
  duration: number;
  /** When the pallet is set down; before this the destination must not show it. */
  placedAt: number;
  at: (t: number) => HandlingState;
  path: Point[];
}

/** Distance from the machine's centre to the middle of a pallet on its forks. */
export const FORK_REACH = 1.6;
const MACHINE_SPEED = 4.5;
const CARRY_HEIGHT = 0.15;

const mix = (a: number, b: number, s: number) => a + (b - a) * s;
const ahead = (p: Pose) => ({ x: p.x + Math.cos(p.yaw) * FORK_REACH, y: p.y + Math.sin(p.yaw) * FORK_REACH });

/** Where the machine stands to serve a position, and which way it faces. */
function stand(a: Anchor): Pose {
  const access = accessPoint(a.code) ?? { x: a.x, y: a.y };
  if (a.zone === "RESERVE" || a.zone === "CAGE") {
    // Along the aisle; the mast reaches sideways, as the rack aisles of the model are too narrow to turn in.
    return { x: access.x, y: Math.max(a.y - FORK_REACH, LAYOUT.axisY), yaw: Math.PI / 2 };
  }
  // On the floor: pull up in front of it, coming from the forklift aisle.
  const north = LAYOUT.axisY >= a.y;
  return { x: a.x, y: a.y + (north ? FORK_REACH : -FORK_REACH), yaw: north ? -Math.PI / 2 : Math.PI / 2 };
}

/** Pick up at one position, carry, set down at another and drive back to where the machine waits. */
export function handling(from: Anchor, to: Anchor, home: Point): Handling {
  const source = stand(from);
  const target = stand(to);
  const toSource = route(home, source);
  const carry = route(source, target);
  const back = route(target, home);
  const travel = (p: Point[]) => Math.min(9, Math.max(1.5, length(p) / MACHINE_SPEED));
  const lift = (h: number) => Math.max(0.6, h / 2.5);
  const steps: { phase: Phase; duration: number }[] = [
    { phase: "travel to pallet", duration: travel(toSource) },
    { phase: "lift forks", duration: lift(from.h) },
    { phase: "pick up", duration: 1.2 },
    { phase: "carry", duration: travel(carry) },
    { phase: "raise to level", duration: lift(to.h) },
    { phase: "set down", duration: 1.2 },
    { phase: "withdraw", duration: lift(to.h) },
    { phase: "return", duration: travel(back) },
  ];
  const duration = steps.reduce((n, s) => n + s.duration, 0);
  const placedAt = steps.slice(0, 6).reduce((n, s) => n + s.duration, 0);
  const moving = (path: Point[], s: number, end: Pose): Pose => {
    const total = length(path);
    const p = pointOn(path, ease(s) * total);
    // Turns to its working direction as it arrives.
    return { x: p.x, y: p.y, yaw: s > 0.97 ? end.yaw : p.dir };
  };
  const src: LoadPose = { x: from.x, y: from.y, h: from.h };
  const dst: LoadPose = { x: to.x, y: to.y, h: to.h };

  const at = (t: number): HandlingState => {
    let left = Math.min(duration, Math.max(0, t));
    let i = 0;
    while (i < steps.length - 1 && left > steps[i].duration) left -= steps[i++].duration;
    const { phase, duration: d } = steps[i];
    const s = ease(left / d);
    const state = (machine: Pose, forkHeight: number, load: LoadPose, carrying: boolean): HandlingState => ({ machine, forkHeight, load, carrying, phase });
    const held = (m: Pose, h: number): LoadPose => ({ ...ahead(m), h });
    switch (phase) {
      case "travel to pallet": return state(moving(toSource, left / d, source), CARRY_HEIGHT, src, false);
      case "lift forks": return state(source, mix(CARRY_HEIGHT, from.h, s), src, false);
      case "pick up": {
        const h = held(source, from.h);
        return state(source, from.h, { x: mix(src.x, h.x, s), y: mix(src.y, h.y, s), h: from.h }, s > 0);
      }
      case "carry": {
        const k = left / d;
        const machine = moving(carry, k, target);
        const height = mix(from.h, CARRY_HEIGHT, ease(k * 4));
        return state(machine, height, held(machine, height), true);
      }
      case "raise to level": {
        const height = mix(CARRY_HEIGHT, to.h, s);
        return state(target, height, held(target, height), true);
      }
      case "set down": {
        const h = held(target, to.h);
        return state(target, to.h, { x: mix(h.x, dst.x, s), y: mix(h.y, dst.y, s), h: to.h }, s < 1);
      }
      case "withdraw": return state(target, mix(to.h, CARRY_HEIGHT, s), dst, false);
      default: return state(moving(back, left / d, target), CARRY_HEIGHT, dst, false);
    }
  };
  return { duration, placedAt, at, path: carry };
}

/* ---------------- loading state ---------------- */

export type LoadState = "empty" | "partly loaded" | "full" | "ready to leave" | "departed";

export function loadState(stage: string, done: number, total: number): LoadState {
  if (/departed|delivered|gate out/.test(stage)) return "departed";
  if (/sealed|documented/.test(stage)) return "ready to leave";
  if (!done) return "empty";
  return total && done >= total ? "full" : "partly loaded";
}

/* ---------------- pick-and-pass ---------------- */

/** Zero-pressure accumulation: a carton moves towards its stop and never into the one ahead. */
export function advanceCartons(cartons: { code: string; at: number; target: number }[], metres: number, gap = 0.75): Map<string, number> {
  const out = new Map<string, number>();
  let ahead = Infinity;
  for (const c of [...cartons].sort((a, b) => b.at - a.at)) {
    const limit = Math.min(c.target, ahead - gap);
    const next = c.at < limit ? Math.min(limit, c.at + metres) : c.at;
    out.set(c.code, next);
    ahead = next;
  }
  return out;
}
