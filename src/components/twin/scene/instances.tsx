/** Many copies of one thing in one draw call each, with per-copy colour and clicking. */
import { useThree, type ThreeEvent } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { Template } from "./assets";

export interface Item {
  id: string;
  /** three.js coordinates of the base centre. */
  x: number;
  y: number;
  z: number;
  /** Target size; the template is stretched to it. */
  w: number;
  h: number;
  d: number;
  turn?: number;
  colour?: string;
}

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const FLAT = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.75 });
export const BOX: Template = { parts: [{ geometry: UNIT_BOX, material: FLAT }], size: new THREE.Vector3(1, 1, 1) };

const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const scale = new THREE.Vector3();
const position = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const colour = new THREE.Color();

export function Instances({ template, items, onPick, material, shadows }: {
  template: Template;
  items: Item[];
  onPick?: (id: string) => void;
  /** Overrides the template's own materials, for example to paint a layer. */
  material?: THREE.Material;
  shadows?: boolean;
}) {
  const refs = useRef<(THREE.InstancedMesh | null)[]>([]);
  const invalidate = useThree((s) => s.invalidate);
  // Buffers are allocated in blocks, so a changing stock does not rebuild them every time.
  const capacity = useMemo(() => Math.max(16, Math.ceil(items.length / 64) * 64), [items.length]);

  useLayoutEffect(() => {
    for (const mesh of refs.current) {
      if (!mesh) continue;
      items.forEach((item, i) => {
        quaternion.setFromAxisAngle(UP, item.turn ?? 0);
        scale.set(item.w / template.size.x, item.h / template.size.y, item.d / template.size.z);
        position.set(item.x, item.y, item.z);
        mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
        mesh.setColorAt(i, colour.set(item.colour ?? "#ffffff"));
      });
      mesh.count = items.length;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    invalidate();
  }, [items, template, capacity, invalidate]);

  const pick = onPick
    ? (e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 6 || e.instanceId === undefined) return;
        e.stopPropagation();
        onPick(items[e.instanceId].id);
      }
    : undefined;

  return (
    <>
      {template.parts.map((part, i) => (
        <instancedMesh
          key={`${i}-${capacity}`}
          ref={(m) => { refs.current[i] = m; }}
          args={[part.geometry, material ?? part.material, capacity]}
          onClick={pick}
          castShadow={shadows}
          // Stock does not receive shadows: at this scale they only stripe the cartons.
        />
      ))}
    </>
  );
}

export const paintMaterial = FLAT;
