/** A machine carrying a pallet between the two places a record names. One pallet, in one place. */
import { useFrame, useThree } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import type { SceneProps } from "../types";
import type { Template, TemplateName } from "./assets";

/** Heading of the model's forks: the reach truck carries on its -x side, the pallet truck on +x. */
const turnOf = (model: "forklift" | "palletJack", yaw: number) => (model === "forklift" ? yaw + Math.PI : yaw);

export function HandlingLayer({ movers, clock, animating, templates }: SceneProps & { templates: Partial<Record<TemplateName, Template>> }) {
  const machines = useRef(new Map<number, THREE.Group>());
  const forks = useRef(new Map<number, THREE.Group>());
  const loads = useRef(new Map<number, THREE.Group>());
  const invalidate = useThree((s) => s.invalidate);
  const jobs = movers.filter((m) => m.handling);

  useFrame(() => {
    let live = false;
    for (const m of jobs) {
      const job = m.handling!;
      const t = clock.current.t - m.born;
      const s = job.at(t);
      const working = t >= 0 && t <= job.duration;
      if (t <= job.duration) live = true;
      const machine = machines.current.get(m.id);
      if (machine) {
        machine.visible = working;
        machine.position.set(s.machine.x, 0, -s.machine.y);
        machine.rotation.y = turnOf(m.model!, s.machine.yaw);
      }
      const carriage = forks.current.get(m.id);
      if (carriage) {
        carriage.visible = working;
        carriage.position.set(s.machine.x, s.forkHeight, -s.machine.y);
        carriage.rotation.y = s.machine.yaw;
      }
      const load = loads.current.get(m.id);
      if (load) {
        // Once set down it is the destination's stock, drawn from the records.
        load.visible = t < job.placedAt;
        load.position.set(s.load.x, s.load.h, -s.load.y);
      }
    }
    if (live && animating) invalidate();
  });

  return (
    <group>
      {jobs.map((m) => (
        <group key={m.id}>
          <group ref={(g) => { if (g) machines.current.set(m.id, g); else machines.current.delete(m.id); }} visible={false}>
            {templates[m.model!]?.parts.map((p, i) => <mesh key={i} geometry={p.geometry} material={p.material} />)}
          </group>
          <group ref={(g) => { if (g) forks.current.set(m.id, g); else forks.current.delete(m.id); }} visible={false}>
            {[-0.35, 0.35].map((z) => (
              <mesh key={z} position={[1.6, -0.06, z]}>
                <boxGeometry args={[1.2, 0.08, 0.16]} />
                <meshStandardMaterial color="#1f2937" />
              </mesh>
            ))}
            <mesh position={[0.95, 0.35, 0]}>
              <boxGeometry args={[0.1, 0.9, 1]} />
              <meshStandardMaterial color="#1f2937" />
            </mesh>
          </group>
          <group ref={(g) => { if (g) loads.current.set(m.id, g); else loads.current.delete(m.id); }}>
            <mesh position={[0, 0.09, 0]}>
              <boxGeometry args={[1.1, 0.16, 1.2]} />
              <meshStandardMaterial color="#8a6a45" />
            </mesh>
            <mesh position={[0, 0.6, 0]}>
              <boxGeometry args={[1, 0.85, 1.1]} />
              <meshStandardMaterial color="#d9b77c" />
            </mesh>
          </group>
        </group>
      ))}
    </group>
  );
}
