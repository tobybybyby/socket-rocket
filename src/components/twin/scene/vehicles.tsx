/**
 * Trucks. A change of dock, a new arrival or a departure in the records is shown as a drive; the
 * first picture places them where the records say without moving anything.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useRef, useState } from "react";
import * as THREE from "three";
import { placePose, vehiclePath, type Path, type Place } from "@/domain/motion";
import type { TwinSnapshot } from "@/domain/twin";
import type { SceneProps } from "../types";
import { vehicleAt, vehiclePlaces } from "./actors";
import type { Template, TemplateName } from "./assets";

type Placed = ReturnType<typeof vehiclePlaces>[number];
interface Entry {
  id: string;
  vehicle: Placed;
  place: Place;
  path: Path | null;
  /** Changes with every new drive, so its clock starts again. */
  drive: number;
}

const same = (a: Place, b: Place) =>
  a.kind === b.kind && (a.kind !== "dock" || a.code === (b as { code: string }).code) && (a.kind !== "wait" || a.slot === (b as { slot: number }).slot);

function next(old: Entry[], vehicles: TwinSnapshot["vehicles"]): Entry[] {
  const out = vehiclePlaces(vehicles).map((v): Entry => {
    const before = old.find((e) => e.id === v.id);
    const outbound = v.direction === "outbound";
    if (!before) return { id: v.id, vehicle: v, place: v.place, path: vehiclePath({ kind: "gate" }, v.place, outbound), drive: 0 };
    if (same(before.place, v.place)) return { ...before, vehicle: v };
    return { id: v.id, vehicle: v, place: v.place, path: vehiclePath(before.place, v.place, outbound), drive: before.drive + 1 };
  });
  // Gone from the records: it drives to its gate and is not drawn after that.
  for (const e of old) {
    if (out.some((o) => o.id === e.id)) continue;
    out.push(e.place.kind === "gate" ? e : { ...e, place: { kind: "gate" }, path: vehiclePath(e.place, { kind: "gate" }, e.vehicle.direction === "outbound"), drive: e.drive + 1 });
  }
  return out;
}

export function Vehicles({ snapshot, clock, animating, onSelect, selection, templates }: SceneProps & { templates: Partial<Record<TemplateName, Template>> }) {
  const [state, setState] = useState(() => ({
    seen: snapshot.vehicles,
    entries: vehiclePlaces(snapshot.vehicles).map((v): Entry => ({ id: v.id, vehicle: v, place: v.place, path: null, drive: 0 })),
  }));
  if (state.seen !== snapshot.vehicles) setState({ seen: snapshot.vehicles, entries: next(state.entries, snapshot.vehicles) });
  const groups = useRef(new Map<string, THREE.Group>());
  const started = useRef(new Map<string, number>());
  const invalidate = useThree((s) => s.invalidate);

  useFrame(() => {
    let live = false;
    for (const e of state.entries) {
      const group = groups.current.get(e.id);
      if (!group) continue;
      let pose = placePose(e.place, e.vehicle.direction === "outbound");
      let moving = false;
      if (e.path) {
        const key = `${e.id}:${e.drive}`;
        let born = started.current.get(key);
        if (born === undefined) started.current.set(key, (born = clock.current.t));
        const t = clock.current.t - born;
        if (t < e.path.duration) {
          pose = e.path.at(t);
          moving = live = true;
        }
      }
      group.visible = moving || e.place.kind !== "gate";
      group.position.set(pose.x, 0, -pose.y);
      const label = vehicleAt.get(e.id);
      if (label) [label[0], label[2]] = [pose.x, -pose.y];
      // The models stand with the cab towards the gates.
      group.rotation.y = Math.atan2(Math.cos(pose.yaw), -Math.sin(pose.yaw));
    }
    if (live && animating) invalidate();
  });

  return (
    <group>
      {state.entries.map((e) => {
        const outbound = e.vehicle.direction === "outbound";
        const template = templates[outbound ? "truckOutbound" : "truckInbound"];
        const filled = e.vehicle.total ? e.vehicle.done / e.vehicle.total : 0;
        return (
          <group
            key={e.id}
            ref={(g) => { if (g) groups.current.set(e.id, g); else groups.current.delete(e.id); }}
            onClick={(ev) => { if (ev.delta <= 6) { ev.stopPropagation(); onSelect({ kind: "vehicle", id: e.id }); } }}
          >
            {template?.parts.map((p, i) => <mesh key={i} geometry={p.geometry} material={p.material} />)}
            {/* How much of its load the records confirm: unloaded for inbound, loaded for outbound. */}
            {template && e.vehicle.total > 0 && filled > 0 && (
              <mesh position={[0, template.size.y + 0.25, -template.size.z / 2 + (template.size.z * filled) / 2]}>
                <boxGeometry args={[0.7, 0.2, template.size.z * filled]} />
                <meshBasicMaterial color={outbound ? "#e07b24" : "#2563eb"} />
              </mesh>
            )}
            {template && selection?.kind === "vehicle" && selection.id === e.id && (
              <mesh position={[0, template.size.y / 2, 0]}>
                <boxGeometry args={[template.size.x + 0.4, template.size.y + 0.4, template.size.z + 0.4]} />
                <meshBasicMaterial color="#0d9488" wireframe />
              </mesh>
            )}
          </group>
        );
      })}
    </group>
  );
}
