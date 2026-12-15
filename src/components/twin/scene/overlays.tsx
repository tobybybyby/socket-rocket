/** Zone tints, routes and movements laid over the model. */
import { Line } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { anchorOf, ZONES, type Zone } from "@/domain/spatial";
import { along, FLOW_ROUTES, FLOW_COLOUR, queueColour, type Point, isAnalytic } from "@/domain/twin";
import type { SceneProps } from "../types";

const v = (p: Point, h: number): [number, number, number] => [p.x, h, -p.y];

function Patch({ zone, colour, opacity, onClick }: { zone: Zone; colour: string; opacity: number; onClick: () => void }) {
  return (
    <mesh position={[(zone.x0 + zone.x1) / 2, 0.09, -(zone.y0 + zone.y1) / 2]} rotation={[-Math.PI / 2, 0, 0]} onClick={(e) => { if (e.delta <= 6) { e.stopPropagation(); onClick(); } }}>
      <planeGeometry args={[zone.x1 - zone.x0, zone.y1 - zone.y0]} />
      <meshBasicMaterial color={colour} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}

function Arrows({ points, colour }: { points: Point[]; colour: string }) {
  return (
    <>
      {points.slice(1).map((b, i) => {
        const a = points[i];
        if (Math.hypot(b.x - a.x, b.y - a.y) < 3) return null;
        const heading = Math.atan2(b.y - a.y, b.x - a.x);
        return (
          <mesh key={i} position={[(a.x + b.x) / 2, 0.5, -(a.y + b.y) / 2]} rotation={[0, heading, -Math.PI / 2]}>
            <coneGeometry args={[0.55, 1.4, 8]} />
            <meshBasicMaterial color={colour} />
          </mesh>
        );
      })}
    </>
  );
}

export function Overlays({ snapshot, layer, selection, onSelect, roof, show }: SceneProps) {
  const zonePaint = useMemo(() => {
    const out = new Map<string, { colour: string; opacity: number }>();
    if (layer === "bottlenecks") for (const z of snapshot.zones) out.set(z.code, { colour: queueColour(z), opacity: 0.5 });
    if (layer === "exceptions") {
      const rank = { warning: ["#e8b931", 1], high: ["#e07b24", 2], critical: ["#c0392b", 3] } as const;
      const worst = new Map<string, number>();
      for (const e of snapshot.exceptions) {
        if (!e.zone || (worst.get(e.zone) ?? 0) >= rank[e.severity][1]) continue;
        worst.set(e.zone, rank[e.severity][1]);
        out.set(e.zone, { colour: rank[e.severity][0], opacity: 0.45 });
      }
    }
    if (isAnalytic(layer)) for (const z of snapshot.zoneMetrics?.[layer] ?? []) out.set(z.code, { colour: z.colour, opacity: 0.5 });
    if (layer === "reverse") for (const code of ["RETURNS", "QUARANTINE", "WING"]) out.set(code, { colour: "#64748b", opacity: 0.35 });
    if (selection?.kind === "zone") out.set(selection.id, { colour: "#0d9488", opacity: 0.4 });
    return out;
  }, [snapshot, layer, selection]);

  return (
    <group>
      {ZONES.filter((z) => zonePaint.has(z.code)).map((z) => (
        <Patch key={z.code} zone={z} {...zonePaint.get(z.code)!} onClick={() => onSelect({ kind: "zone", id: z.code })} />
      ))}
      {show.zones && ZONES.map((z) => (
        <Line key={z.code} points={[[z.x0, 0.2, -z.y0], [z.x1, 0.2, -z.y0], [z.x1, 0.2, -z.y1], [z.x0, 0.2, -z.y1], [z.x0, 0.2, -z.y0]]} color={z.confidence === "provisional" ? "#b45309" : "#0f172a"} lineWidth={1.5} dashed={z.confidence === "provisional"} dashSize={0.8} gapSize={0.5} />
      ))}
      {(layer === "flow" || show.flow) &&
        FLOW_ROUTES.map((r) => (
          <group key={r.label}>
            <Line points={r.points.map((p) => v(p, 0.5))} color={FLOW_COLOUR[r.flow]} lineWidth={3} />
            <Arrows points={r.points} colour={FLOW_COLOUR[r.flow]} />
          </group>
        ))}
      {layer === "exceptions" &&
        snapshot.exceptions.filter((e) => e.location).map((e) => <Flag key={e.id} code={e.location!} onClick={() => onSelect({ kind: "exception", id: e.id })} />)}
      {roof && (
        <mesh position={[-4.75, 10, -17.5]}>
          <boxGeometry args={[65, 0.1, 44]} />
          <meshStandardMaterial color="#e2e8f0" transparent opacity={0.28} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

function Flag({ code, onClick }: { code: string; onClick: () => void }) {
  const at = anchorOf(code);
  if (!at) return null;
  return (
    <mesh position={[at.x, 7.6, -at.y]} rotation={[Math.PI, 0, 0]} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <coneGeometry args={[0.7, 1.6, 4]} />
      <meshBasicMaterial color="#c0392b" />
    </mesh>
  );
}

/** A marker travelling the recorded movement. It is an illustration: the route is estimated. */
export function Movers({ movers, clock, animating }: SceneProps) {
  const refs = useRef(new Map<number, THREE.Group>());
  const invalidate = useThree((s) => s.invalidate);
  useFrame(() => {
    let live = false;
    for (const m of movers) {
      if (m.handling) continue;
      const g = refs.current.get(m.id);
      if (!g) continue;
      const t = (clock.current.t - m.born) / m.duration;
      g.visible = t >= 0 && t <= 1.25;
      if (t <= 1.25) live = true;
      const p = along(m.path, t);
      g.position.set(p.x, 0, -p.y);
      g.rotation.y = p.heading;
    }
    if (live && animating) invalidate();
  });
  return (
    <group>
      {movers.filter((m) => !m.handling).map((m) => (
        <group key={m.id}>
          <Line points={m.path.map((p) => v(p, 0.35))} color={m.colour} lineWidth={2} dashed dashSize={0.8} gapSize={0.4} />
          <group ref={(g) => { if (g) refs.current.set(m.id, g); else refs.current.delete(m.id); }}>
            <mesh position={[0, 1, 0]}>
              <boxGeometry args={[1.2, 0.9, 1.1]} />
              <meshStandardMaterial color={m.colour} />
            </mesh>
            <mesh position={[1.1, 1, 0]} rotation={[0, 0, -Math.PI / 2]}>
              <coneGeometry args={[0.45, 0.9, 8]} />
              <meshBasicMaterial color={m.colour} />
            </mesh>
          </group>
        </group>
      ))}
    </group>
  );
}
