/** Vehicles, equipment, people, cartons and staged loads that the records say are there. */
import { Line } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { advanceCartons, placePose, type Place } from "@/domain/motion";
import { anchorOf, CONVEYOR_HEIGHT, CONVEYOR_PATH, DOCKS, FLOW_RACKS, LAYOUT, zoneByCode } from "@/domain/spatial";
import { accessPoint, along, equipmentColour, pathLength, type TwinSnapshot } from "@/domain/twin";
import type { SceneProps } from "../types";
import type { Template, TemplateName } from "./assets";
import { BOX, Instances, type Item } from "./instances";

type Templates = Partial<Record<TemplateName, Template>>;

/** The model's own size, so nothing is stretched. */
const own = (t: Template, id: string, x: number, y: number, extra: Partial<Item> = {}): Item => ({
  id, x, y: 0, z: -y, w: t.size.x, h: t.size.y, d: t.size.z, ...extra,
});

export function vehiclePlaces(vehicles: TwinSnapshot["vehicles"]) {
  let waiting = 0;
  return vehicles.map((v) => {
    const dock = DOCKS.find((d) => d.code === v.dock);
    const place: Place = dock ? { kind: "dock", code: dock.code } : { kind: "wait", slot: waiting++ };
    return { ...v, place, ...placePose(place, v.direction === "outbound") };
  });
}

export function workerPlaces(workers: TwinSnapshot["workers"]) {
  const used = new Map<string, number>();
  return workers.map((w, i) => {
    const at = w.location ? accessPoint(w.location) : null;
    const zone = zoneByCode(w.zone);
    const base = at ?? (zone ? { x: (zone.x0 + zone.x1) / 2, y: (zone.y0 + zone.y1) / 2 } : { x: 0, y: 14 });
    const key = `${base.x.toFixed(0)},${base.y.toFixed(0)}`;
    const n = used.get(key) ?? 0;
    used.set(key, n + 1);
    return { id: `${i}`, x: base.x + (n % 4) * 0.9, y: base.y - Math.floor(n / 4) * 0.9, worker: w };
  });
}

export const workerColour = (status: string) => (status === "Waiting" || status === "Assigned" ? "#e8b931" : status === "Blocked" ? "#c0392b" : "#0d9488");

/** A person and the equipment the records assign to them. */
export function connectors(snapshot: Pick<TwinSnapshot, "workers" | "equipment">) {
  return workerPlaces(snapshot.workers).flatMap((p) => {
    const e = snapshot.equipment.find((x) => x.code === p.worker.equipment);
    return e ? [{ id: `${p.id}-${e.code}`, from: { x: p.x, y: p.y }, to: e.at }] : [];
  });
}

export function Actors({ snapshot, layer, selection, onSelect, templates, transit }: SceneProps & { templates: Templates }) {
  const people = useMemo(() => workerPlaces(snapshot.workers), [snapshot.workers]);
  const equipment = snapshot.equipment;

  const groups = useMemo(() => {
    // A machine shown carrying a pallet is not also shown parked.
    const machines = (model: "forklift" | "stacker" | "palletJack") => equipment.filter((e) => e.model === model).slice(model === "forklift" ? transit.busy.forklift : model === "stacker" ? transit.busy.palletJack : 0);
    const items = (name: TemplateName, list: { id: string; x: number; y: number }[], extra: Partial<Item> = {}) => {
      const t = templates[name];
      return t ? list.map((v) => own(t, v.id, v.x, v.y, extra)) : [];
    };
    return {
      forklift: items("forklift", machines("forklift").map((e) => ({ id: e.code, ...e.at }))),
      stacker: items("stacker", machines("stacker").map((e) => ({ id: e.code, ...e.at }))),
      palletJack: items("palletJack", machines("palletJack").map((e) => ({ id: e.code, ...e.at }))),
      worker: items("worker", people),
    };
  }, [people, equipment, templates, transit.busy]);

  const away = new Set((["forklift", "stacker"] as const).flatMap((model) => equipment.filter((e) => e.model === model).slice(0, model === "forklift" ? transit.busy.forklift : transit.busy.palletJack).map((e) => e.code)));

  const staged = useMemo(() => {
    const pallets: Item[] = [];
    const goods: Item[] = [];
    for (const s of snapshot.staged) {
      const a = anchorOf(s.position);
      // Loaded goods are on the vehicle; goods still being carried here are on the machine.
      if (!a || !s.ready || transit.hidden.has(s.position)) continue;
      pallets.push({ id: s.position, x: a.x, y: 0, z: -a.y, w: a.w, h: 0.18, d: a.d * 0.85 });
      goods.push({ id: s.position, x: a.x, y: 0.18, z: -a.y, w: a.w * 0.9, h: s.kind === "COIL" ? 0.5 : 0.9, d: a.d * 0.75, colour: "#d9b77c" });
    }
    return { pallets, goods };
  }, [snapshot.staged, transit.hidden]);

  const select = (id: string) => onSelect({ kind: "equipment", id });
  const selected = selection?.kind === "equipment" ? equipment.find((e) => e.code === selection.id) : null;

  return (
    <group>
      {(["forklift", "stacker", "palletJack"] as const).map((k) => templates[k] && <Instances key={k} template={templates[k]} items={groups[k]} onPick={select} />)}
      {templates.worker && <Instances template={templates.worker} items={groups.worker} onPick={(id) => onSelect({ kind: "worker", id })} />}
      <Instances template={templates.pallet ?? BOX} items={staged.pallets} onPick={(id) => onSelect({ kind: "staged", id })} />
      <Instances template={BOX} items={staged.goods} onPick={(id) => onSelect({ kind: "staged", id })} />

      {(layer === "workforce" || layer === "equipment") && (
        <>
          {connectors(snapshot).map((c) => <Line key={c.id} points={[[c.from.x, 1.8, -c.from.y], [c.to.x, 1.8, -c.to.y]]} color="#0d9488" lineWidth={2} dashed dashSize={0.6} gapSize={0.4} />)}
          {people.map((p) => (
            <mesh key={p.id} position={[p.x, 0.07, -p.y]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.55, 0.85, 20]} />
              <meshBasicMaterial color={workerColour(p.worker.status)} />
            </mesh>
          ))}
        </>
      )}

      {/* Status rings under equipment. */}
      {(layer === "equipment" || layer === "live") &&
        equipment.filter((e) => e.model && !away.has(e.code)).map((e) => (
          <mesh key={e.code} position={[e.at.x, 0.06, -e.at.y]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[1.3, layer === "equipment" ? 1.9 : 1.55, 24]} />
            <meshBasicMaterial color={equipmentColour(e.status)} />
          </mesh>
        ))}
      {layer === "equipment" &&
        equipment.filter((e) => !e.model).map((e) => (
          <mesh key={e.code} position={[e.at.x, 2.2, -e.at.y]} onClick={(ev) => { ev.stopPropagation(); onSelect({ kind: "equipment", id: e.code }); }}>
            <octahedronGeometry args={[0.6]} />
            <meshStandardMaterial color={equipmentColour(e.status)} />
          </mesh>
        ))}
      {selected && (
        <mesh position={[selected.at.x, 1.6, -selected.at.y]}>
          <boxGeometry args={[4.6, 3.2, 2.2]} />
          <meshBasicMaterial color="#0d9488" wireframe />
        </mesh>
      )}
    </group>
  );
}

/** Distance along the belt of a point on the pick line. */
const along0 = (x: number) => x - CONVEYOR_PATH[0].x;

/** Where each carton is heading: the next station that still has a pick for it, else packing. */
export function cartonTargets(cartons: TwinSnapshot["cartons"]) {
  const total = pathLength(CONVEYOR_PATH);
  let queue = 0;
  return cartons.map((c) => {
    const stop = c.status === "picking" ? c.stops.find((s) => !s.done) : undefined;
    const rack = stop ? FLOW_RACKS[stop.rack - 1] : undefined;
    return { ...c, stop, target: rack ? along0((rack.x0 + rack.x1) / 2) : total - 0.4 - queue++ * 0.75 };
  });
}

/** Positions other layers follow: labels read these arrays every frame. */
export const cartonAt = new Map<string, [number, number, number]>();
export const lampAt = new Map<number, [number, number, number]>();
export const vehicleAt = new Map<string, [number, number, number]>();
/** Far below the floor, so a label there is off screen. */
const HIDDEN = -999;
const cell = <K,>(map: Map<K, [number, number, number]>, key: K) => map.get(key) ?? map.set(key, [0, HIDDEN, 0]).get(key)!;

/** Cartons ride the belt at 30 m a minute, stop at each station with a pick and wait there for its confirmation. */
export function Conveyor({ snapshot, clock, animating, onSelect, selection }: SceneProps) {
  const refs = useRef(new Map<string, THREE.Mesh>());
  const lamps = useRef<(THREE.Mesh | null)[]>([]);
  const at = useRef(new Map<string, number>());
  const first = useRef(true);
  const last = useRef(0);
  const invalidate = useThree((s) => s.invalidate);
  const total = pathLength(CONVEYOR_PATH);
  const cartons = useMemo(() => cartonTargets(snapshot.cartons), [snapshot.cartons]);

  useLayoutEffect(() => {
    // The first picture shows cartons at their stations; later arrivals enter at the start of the belt.
    for (const c of cartons) if (!at.current.has(c.code)) at.current.set(c.code, first.current ? c.target : 0);
    first.current = false;
    for (const code of at.current.keys()) {
      if (cartons.some((c) => c.code === code)) continue;
      at.current.delete(code);
      cartonAt.delete(code);
    }
    invalidate();
  }, [cartons, invalidate]);

  useFrame(() => {
    // Frames are only drawn when something changes, so a long pause must not become a jump.
    const dt = Math.min(0.2, clock.current.t - last.current);
    last.current = clock.current.t;
    let moving = false;
    if (animating && snapshot.conveyor.available && dt > 0) {
      const moved = advanceCartons(cartons.map((c) => ({ code: c.code, at: at.current.get(c.code) ?? c.target, target: c.target })), 0.5 * dt);
      for (const [code, metres] of moved) {
        if (metres !== at.current.get(code)) moving = true;
        at.current.set(code, metres);
      }
    }
    const lit = new Set<number>();
    for (const c of cartons) {
      const metres = at.current.get(c.code) ?? c.target;
      const p = along(CONVEYOR_PATH, metres / total);
      refs.current.get(c.code)?.position.set(p.x, CONVEYOR_HEIGHT + 0.25, -p.y);
      const label = cell(cartonAt, c.code);
      [label[0], label[1], label[2]] = [p.x, CONVEYOR_HEIGHT + 1.1, -p.y];
      if (c.stop && snapshot.conveyor.available && Math.abs(metres - c.target) < 0.05) lit.add(c.stop.rack);
    }
    FLOW_RACKS.forEach((r, i) => {
      const lamp = lamps.current[i];
      if (lamp) lamp.visible = lit.has(i + 1);
      const label = cell(lampAt, i + 1);
      [label[0], label[1], label[2]] = [(r.x0 + r.x1) / 2, lit.has(i + 1) ? 4.3 : HIDDEN, -LAYOUT.flow.y];
    });
    if (moving) invalidate();
  });

  return (
    <group>
      {cartons.map((c) => (
        <mesh
          key={c.code}
          ref={(m) => { if (m) refs.current.set(c.code, m); else refs.current.delete(c.code); }}
          onClick={(e) => { e.stopPropagation(); onSelect({ kind: "carton", id: c.code }); }}
        >
          <boxGeometry args={[0.55, 0.45, 0.55]} />
          <meshStandardMaterial color={selection?.kind === "carton" && selection.id === c.code ? "#0d9488" : c.status === "picking" ? "#c8964b" : "#8b6b3d"} />
        </mesh>
      ))}
      {/* Pick-to-light over each carton-flow rack: lit while a carton waits below for its confirmation. */}
      {FLOW_RACKS.map((r, i) => (
        <mesh key={r.code} ref={(m) => { lamps.current[i] = m; }} visible={false} position={[(r.x0 + r.x1) / 2, 3.9, -LAYOUT.flow.y]}>
          <boxGeometry args={[1.4, 0.3, 0.3]} />
          <meshBasicMaterial color="#22c55e" />
        </mesh>
      ))}
      {!snapshot.conveyor.available &&
        CONVEYOR_PATH.slice(1).map((b, i) => {
          const a = CONVEYOR_PATH[i];
          return (
            <mesh key={i} position={[(a.x + b.x) / 2, CONVEYOR_HEIGHT + 0.05, -(a.y + b.y) / 2]}>
              <boxGeometry args={[Math.abs(b.x - a.x) + 0.9, 0.12, Math.abs(b.y - a.y) + 0.9]} />
              <meshBasicMaterial color="#c0392b" transparent opacity={0.55} />
            </mesh>
          );
        })}
    </group>
  );
}
