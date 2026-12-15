/** The original building, grounds and fixed equipment, as exported from the Blender file. */
import { useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { useStaticModel } from "./assets";

function matte(m: THREE.MeshStandardMaterial) {
  return new THREE.MeshLambertMaterial({
    name: m.name, color: m.color, map: m.map, vertexColors: m.vertexColors, transparent: m.transparent,
    opacity: m.opacity, alphaTest: m.alphaTest, side: m.side, depthWrite: m.depthWrite,
  });
}

export function StaticModel({ walls, offices, parked, landscape, dimmed, isolated, shadows, onGround }: { walls: boolean; offices: boolean; parked: boolean; landscape: boolean; dimmed: boolean; isolated: boolean; shadows: boolean; onGround: () => void }) {
  const source = useStaticModel();
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const model = useMemo(() => {
    const copy = source.clone(true);
    copy.traverse((o) => {
      const mesh = o as THREE.Mesh;
      // Copied once, so dimming never changes the originals, and as a matte material: much cheaper to shade
      // and closer to the flat look of the source model.
      if (mesh.isMesh) mesh.material = matte(mesh.material as THREE.MeshStandardMaterial);
    });
    return copy;
  }, [source]);

  useLayoutEffect(() => {
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const layer = (mesh.parent?.name ?? "") + mesh.name;
      mesh.castShadow = shadows && !layer.includes("static-site");
      mesh.receiveShadow = shadows;
      const m = mesh.material as THREE.MeshLambertMaterial & { userData: { opacity?: number; transparent?: boolean } };
      m.userData.opacity ??= m.opacity;
      m.userData.transparent ??= m.transparent;
      const faded = dimmed && !layer.includes("static-markings");
      const transparent = faded || m.userData.transparent;
      if (m.transparent !== transparent) m.needsUpdate = true;
      m.transparent = transparent;
      m.opacity = faded ? m.userData.opacity * 0.3 : m.userData.opacity;
      m.depthWrite = !faded;
    });
    // A rack seen on its own: the neighbouring racks, fences and walls are taken out of the way.
    for (const [name, shown] of [["static-walls", walls && !isolated], ["static-racks", !isolated], ["static-fixtures", !isolated], ["static-offices", offices && !isolated], ["static-parked", parked], ["static-landscape", landscape]] as const) {
      const part = model.getObjectByName(name);
      if (part) part.visible = shown;
    }
    get().gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [model, walls, offices, parked, landscape, dimmed, isolated, shadows, get, invalidate]);

  return <primitive object={model} onClick={(e: { delta: number; stopPropagation: () => void }) => { if (e.delta <= 6) onGround(); }} />;
}
