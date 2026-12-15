/** The overlays of Spatial Validation Mode: anchors, volumes, zone outlines and drive paths. */
import { Line } from "@react-three/drei";
import { useMemo } from "react";
import * as THREE from "three";
import { anchorOf, ZONES } from "@/domain/spatial";
import { NETWORK, type Point } from "@/domain/twin";
import type { SceneProps } from "../types";
import { STATUS } from "../validation-panel";
import { BOX, Instances, type Item } from "./instances";

const FLAT = new THREE.MeshBasicMaterial({ color: "#ffffff" });
const WIRE = new THREE.MeshBasicMaterial({ color: "#ffffff", wireframe: true, transparent: true, opacity: 0.35 });
const at = (p: Point, h: number): [number, number, number] => [p.x, h, -p.y];

export function Validation({ validation, onSelect, levelShown }: SceneProps) {
  const report = validation?.report;
  const { points, volumes } = useMemo(() => {
    const points: Item[] = [];
    const volumes: Item[] = [];
    for (const [code, status] of Object.entries(report?.status ?? {})) {
      const a = anchorOf(code);
      if (!a || (levelShown && /^R\d\d-/.test(code) && !code.includes(`-L0${levelShown}-`))) continue;
      const colour = STATUS[status].colour;
      points.push({ id: code, x: a.x, y: a.h + a.t / 2, z: -a.y, w: 0.3, h: 0.3, d: 0.3, colour });
      volumes.push({ id: code, x: a.x, y: a.h, z: -a.y, w: a.w, h: a.t, d: a.d, colour });
    }
    return { points, volumes };
  }, [report, levelShown]);
  const network = useMemo(() => NETWORK.flatMap(([a, b]) => [at(a, 0.45), at(b, 0.45)]), []);
  if (!validation) return null;
  const pick = (id: string) => onSelect({ kind: "location", id });
  return (
    <group>
      {validation.anchors && <Instances template={BOX} items={points} material={FLAT} onPick={pick} />}
      {validation.volumes && <Instances template={BOX} items={volumes} material={WIRE} />}
      {validation.zones && ZONES.map((z) => (
        <Line key={z.code} lineWidth={2} color={z.confidence === "provisional" ? STATUS.provisional.colour : "#0f172a"} dashed={z.confidence === "provisional"} dashSize={0.8} gapSize={0.5}
          points={[{ x: z.x0, y: z.y0 }, { x: z.x1, y: z.y0 }, { x: z.x1, y: z.y1 }, { x: z.x0, y: z.y1 }, { x: z.x0, y: z.y0 }].map((p) => at(p, 0.25))} />
      ))}
      {validation.paths && (
        <>
          <Line segments points={network} color="#0891b2" lineWidth={2} />
          {validation.report.routes.map((r) => <Line key={r.name} points={r.points.map((p) => at(p, 0.6))} color={STATUS.invalid.colour} lineWidth={3} />)}
        </>
      )}
    </group>
  );
}
