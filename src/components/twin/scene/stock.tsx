/** Inventory, drawn from the records: an empty position is empty. */
import { useMemo } from "react";
import { anchorOf, faceCodes, FACE_X, RACK_FACES, RESERVE, type Anchor } from "@/domain/spatial";
import { paintOf, type LocationState } from "@/domain/twin";
import { focusedFace, type SceneProps } from "../types";
import type { Template, TemplateName } from "./assets";
import { BOX, Instances, paintMaterial, type Item } from "./instances";

const EXPLODE = 1.4;

/** Scale height by which a level is raised in the exploded rack view. */
function lift(a: Anchor, exploded: boolean) {
  const level = RESERVE.levelZ.indexOf(a.h);
  return exploded && level > 0 ? level * EXPLODE : 0;
}

const item = (a: Anchor, extra: Partial<Item> = {}): Item => ({ id: a.code, x: a.x, y: a.h, z: -a.y, w: a.w, h: a.t, d: a.d, ...extra });

export function Stock({ snapshot, stock, layer, level, selection, onSelect, highlight, levelShown, exploded, templates, shadows, quality, transit, match }: SceneProps & { templates: Partial<Record<TemplateName, Template>>; shadows: boolean }) {
  const face = level === "rack" ? focusedFace(selection) : null;
  const maxPicks = useMemo(() => snapshot.locations.reduce((n, l) => Math.max(n, l.picks), 0), [snapshot]);

  const { natural, painted, empties, lanes } = useMemo(() => {
    const natural: Item[] = [];
    const painted: Item[] = [];
    const empties: Item[] = [];
    const lanes: Item[] = [];
    for (const l of snapshot.locations) {
      const a = anchorOf(l.code);
      if (!a) continue;
      const reserve = l.type === "RESERVE";
      if (face && reserve && !l.code.startsWith(face)) continue;
      if (reserve && levelShown && a.h !== RESERVE.levelZ[levelShown - 1]) continue;
      const up = reserve && face && l.code.startsWith(face) ? lift(a, exploded) : 0;
      const out = !!match && !match.has(l.code);
      const paint = out ? null : paintOf(layer, l, maxPicks);
      // A pallet still on the forks is not yet shown in its position.
      const filled = l.pieces + l.coils > 0 && !transit.hidden.has(l.code);
      const forward = l.type === "CARTON_LANE" || l.type === "PICK_FACE";
      if (!filled) {
        // A marker, not a pallet: reserved, blocked and similar states of an empty position.
        if (paint) empties.push(item(a, { y: a.h + up, h: 0.08, colour: paint.colour }));
        continue;
      }
      const share = forward && l.max ? Math.min(1, Math.max(0.15, (l.cartons ?? 0) / l.max)) : 1;
      const boxed = item(a, { y: a.h + up, h: a.t * (forward ? share : 1) });
      // Layers other than the live view colour every stored unit, or leave it out of the picture.
      if (out) painted.push({ ...boxed, colour: "#e2e8f0" });
      else if (paint && !(layer === "live" && paint.label === "Stock")) painted.push({ ...boxed, colour: paint.colour });
      else if (layer === "live" || layer === "occupancy" || layer === "workforce" || layer === "equipment" || layer === "flow" || layer === "exceptions" || layer === "bottlenecks") {
        (forward ? lanes : natural).push(boxed);
      } else painted.push({ ...boxed, colour: "#cbd5e1" });
    }
    return { natural, painted, empties, lanes };
  }, [snapshot, layer, levelShown, exploded, face, maxPicks, transit.hidden, match]);

  /* The rack in focus shows every slot, filled or not, so an empty one can be chosen. */
  const slots = useMemo(() => {
    if (!face) return [];
    return faceCodes(face).flatMap((code) => {
      const a = anchorOf(code)!;
      if (levelShown && a.h !== RESERVE.levelZ[levelShown - 1]) return [];
      const l = stock.get(code);
      return l && l.pieces + l.coils > 0 ? [] : [item(a, { y: a.h + lift(a, exploded), h: 0.04, colour: "#e2e8f0" })];
    });
  }, [face, stock, levelShown, exploded]);

  const marks = useMemo(() => {
    const codes = [...highlight, ...(selection?.kind === "location" ? [selection.id] : [])];
    return codes.flatMap((code) => {
      const a = anchorOf(code);
      if (!a) return [];
      const up = face && code.startsWith(face) ? lift(a, exploded) : 0;
      return [{ code, x: a.x, y: a.h + up + Math.max(a.t, 0.4) / 2, z: -a.y, w: a.w + 0.18, h: Math.max(a.t, 0.4) + 0.18, d: a.d + 0.18 }];
    });
  }, [highlight, selection, face, exploded]);

  /* Uprights and beams of the isolated face, in the blue and orange of the original racking. */
  const frame = useMemo(() => {
    if (!face) return { uprights: [] as Item[], beams: [] as Item[] };
    const x = FACE_X[Number(face.slice(1)) - 1];
    const section = (RESERVE.y1 - RESERVE.y0) / 8;
    const top = RESERVE.levelZ[4] + (exploded ? 4 * EXPLODE : 0) + 1.1;
    const edges = [-1, 1].map((side) => x + (side * RESERVE.faceWidth) / 2);
    const uprights = edges.flatMap((ex) =>
      Array.from({ length: 9 }, (_, i): Item => ({ id: face, x: ex, y: 0, z: -(RESERVE.y0 + i * section), w: 0.12, h: top, d: 0.12, colour: "#3f48cc" })),
    );
    const beams = RESERVE.levelZ.slice(1).flatMap((h, i) =>
      edges.map((ex): Item => ({ id: face, x: ex, y: h - 0.14 + (exploded ? (i + 1) * EXPLODE : 0), z: -(RESERVE.y0 + RESERVE.y1) / 2, w: 0.08, h: 0.1, d: RESERVE.y1 - RESERVE.y0, colour: "#ff7f27" })),
    );
    return { uprights, beams };
  }, [face, exploded]);

  // Level of detail: from across the site a pallet load is a box; inside, it is the model's cartons.
  const detailed = level !== "site" && quality !== "low";
  const load = (detailed ? templates.load : null) ?? BOX;
  const carton = templates.carton ?? BOX;
  const pick = (id: string) => onSelect({ kind: "location", id });
  return (
    <group>
      <Instances key={load === BOX ? "far" : "near"} template={load} items={load === BOX ? natural.map((i) => ({ ...i, colour: "#d9b77c" })) : natural} onPick={pick} shadows={shadows} />
      <Instances template={carton} items={lanes} onPick={pick} />
      <Instances template={BOX} items={painted} material={paintMaterial} onPick={pick} shadows={shadows} />
      <Instances template={BOX} items={empties} material={paintMaterial} onPick={pick} />
      <Instances template={BOX} items={slots} material={paintMaterial} onPick={pick} />
      <Instances template={BOX} items={frame.uprights} material={paintMaterial} />
      <Instances template={BOX} items={frame.beams} material={paintMaterial} />
      {marks.map((m) => (
        <mesh key={m.code} position={[m.x, m.y, m.z]}>
          <boxGeometry args={[m.w, m.h, m.d]} />
          <meshBasicMaterial color="#0d9488" wireframe />
        </mesh>
      ))}
      {/* A rack face can be chosen anywhere along it, empty or not. */}
      {level !== "rack" &&
        RACK_FACES.map((f, i) => (
          <mesh
            key={f.face}
            position={[FACE_X[i], 0.12, -(RESERVE.y0 - 0.5)]}
            onClick={(e) => { if (e.delta <= 6) { e.stopPropagation(); onSelect({ kind: "face", id: f.face }); } }}
          >
            <boxGeometry args={[RESERVE.faceWidth * 0.9, 0.2, 1]} />
            <meshStandardMaterial color={selection?.kind === "face" && selection.id === f.face ? "#0d9488" : "#1d4ed8"} />
          </mesh>
        ))}
    </group>
  );
}

export type { LocationState };
