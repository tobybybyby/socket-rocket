/** Loading of the exported model files. Both are loaded once and shared. */
import { useGLTF } from "@react-three/drei";
import { useMemo } from "react";
import * as THREE from "three";
import { MEASURED } from "@/domain/spatial";

/** The corrected variant; the first export stays beside it as warehouse-static.glb. */
declare const __ASSET_BASE__: string | undefined;
/** The Pages build serves from a sub-path; the full application serves from the root. */
const base = typeof __ASSET_BASE__ === "string" ? __ASSET_BASE__ : "/";
export const STATIC_URL = `${base}models/warehouse-static-r2.glb`;
export const TEMPLATE_URL = `${base}models/warehouse-templates.glb`;
const DRACO = `${base}draco/`;

export type TemplateName = "load" | "pallet" | "carton" | "forklift" | "stacker" | "palletJack" | "truckInbound" | "truckOutbound" | "worker";

export interface Template {
  parts: { geometry: THREE.BufferGeometry; material: THREE.Material }[];
  /** Width (x), height, depth (z) in metres. */
  size: THREE.Vector3;
}

export const useStaticModel = () => useGLTF(STATIC_URL, DRACO).scene;

export function useTemplates(): Partial<Record<TemplateName, Template>> {
  const scene = useGLTF(TEMPLATE_URL, DRACO).scene;
  return useMemo(() => {
    const out: Partial<Record<TemplateName, Template>> = {};
    for (const node of scene.children) {
      const name = node.name.replace("tpl-", "") as TemplateName;
      const parts: Template["parts"] = [];
      node.updateMatrixWorld(true);
      node.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) parts.push({ geometry: mesh.geometry, material: mesh.material as THREE.Material });
      });
      const box = new THREE.Box3().setFromObject(node);
      if (parts.length) out[name] = { parts, size: box.getSize(new THREE.Vector3()) };
    }
    return out;
  }, [scene]);
}

export const MISSING_TEMPLATES = (["load", "pallet", "carton", "forklift", "stacker", "palletJack", "truckInbound", "truckOutbound", "worker"] as const)
  .filter((n) => !(n in MEASURED.templates));
