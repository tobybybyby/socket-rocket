/** Screen-space labels that never overlap: lower-priority ones give way. */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { loadState } from "@/domain/motion";
import { anchorOf, DOCKS, faceCodes, FACE_X, GATES, RACK_FACES, RESERVE, ZONES } from "@/domain/spatial";
import { focusedFace, type SceneProps, type Selection } from "../types";
import { cartonAt, lampAt, vehicleAt, vehiclePlaces, workerPlaces } from "./actors";

interface Label {
  key: string;
  text: string;
  at: [number, number, number];
  priority: number;
  select?: Selection;
}

const SITE_ZONES = new Set(["RESERVE", "WING", "CHARGING", "YARD", "GATE1", "GATE2", "GATE3", "OFFICE", "PARKING"]);
const GATE_KEYS = new Set(Object.keys(GATES).map((k) => k.replace("G", "GATE")));

export function labelsFor({ snapshot, layer, level, selection, highlight, validation, levelShown }: SceneProps): Label[] {
  const out: Label[] = [];
  const zone = (code: string, priority: number) => {
    const z = ZONES.find((x) => x.code === code)!;
    out.push({ key: z.code, text: z.name, at: [(z.x0 + z.x1) / 2, GATE_KEYS.has(z.code) ? 3 : 1.5, -(z.y0 + z.y1) / 2], priority, select: { kind: "zone", id: z.code } });
  };
  if (level === "rack") {
    for (const [i, f] of RACK_FACES.entries()) out.push({ key: f.face, text: f.face, at: [FACE_X[i], 7, -(RESERVE.y0 - 0.5)], priority: 3, select: { kind: "face", id: f.face } });
  } else {
    for (const z of ZONES) {
      if (level === "site" ? !SITE_ZONES.has(z.code) : GATE_KEYS.has(z.code) || z.code === "CAGE") continue;
      zone(z.code, z.code === "RESERVE" ? 6 : 4);
    }
    if (level === "warehouse") for (const d of DOCKS) out.push({ key: `dock-${d.code}`, text: d.code, at: [d.x, 4.2, 4], priority: 5, select: { kind: "location", id: `DOCK-${d.code}` } });
  }
  if (layer === "bottlenecks") {
    for (const z of snapshot.zones) {
      const at = ZONES.find((x) => x.code === z.code);
      if (at) out.push({ key: `q-${z.code}`, text: `${z.openTasks} tasks${z.oldestMinutes !== null ? ` · ${z.oldestMinutes} min` : ""}`, at: [(at.x0 + at.x1) / 2, 3.5, -(at.y0 + at.y1) / 2], priority: 8 });
    }
  }
  if (layer === "workforce") for (const p of workerPlaces(snapshot.workers)) out.push({ key: `w-${p.id}`, text: `${p.worker.label}: ${p.worker.task}`, at: [p.x, 2.6, -p.y], priority: 7, select: { kind: "worker", id: p.id } });
  if (layer === "equipment") for (const e of snapshot.equipment) out.push({ key: `e-${e.code}`, text: `${e.code} · ${e.status}`, at: [e.at.x, 3, -e.at.y], priority: e.status === "Fault" ? 9 : 7, select: { kind: "equipment", id: e.code } });
  if (layer === "live" && level === "warehouse") {
    for (const v of vehiclePlaces(snapshot.vehicles)) {
      let at = vehicleAt.get(v.id);
      if (!at) vehicleAt.set(v.id, (at = [v.x, 5, -v.y]));
      out.push({ key: v.id, text: `${v.plate} · ${v.state}${v.direction === "outbound" ? ` · ${loadState(v.state, v.done, v.total)}` : ""}`, at, priority: 6, select: { kind: "vehicle", id: v.id } });
    }
  }
  if (validation?.ids) {
    // Faces always; sections, levels and position ids for the face being looked at.
    for (const [i, f] of RACK_FACES.entries()) if (level !== "rack") out.push({ key: f.face, text: f.face, at: [FACE_X[i], 7.6, -RESERVE.y0], priority: 8, select: { kind: "face", id: f.face } });
    const face = focusedFace(selection);
    if (face) {
      const x = FACE_X[Number(face.slice(1)) - 1];
      for (let s = 1; s <= 8; s++) out.push({ key: `s${s}`, text: `S0${s}`, at: [x, 8.2, -(RESERVE.y0 + ((s - 0.5) * (RESERVE.y1 - RESERVE.y0)) / 8)], priority: 9 });
      for (const [l, h] of RESERVE.levelZ.entries()) out.push({ key: `l${l}`, text: `L0${l + 1}`, at: [x, h + 0.5, -(RESERVE.y0 - 0.6)], priority: 9 });
      for (const code of faceCodes(face)) {
        const p = anchorOf(code)!;
        if (p.h === RESERVE.levelZ[(levelShown ?? 1) - 1]) out.push({ key: `id-${code}`, text: code.slice(4), at: [p.x, p.h + p.t / 2, -p.y], priority: 6, select: { kind: "location", id: code } });
      }
    }
  }
  if (level !== "site") {
    // These positions are moved by the conveyor every frame; the label follows the array.
    for (const c of snapshot.cartons) {
      let at = cartonAt.get(c.code);
      if (!at) cartonAt.set(c.code, (at = [0, -999, 0]));
      const chosenCarton = selection?.kind === "carton" && selection.id === c.code;
      out.push({ key: `c-${c.code}`, text: `${c.customerCode} · ${c.order} · ${c.done}/${c.total} lines`, at, priority: chosenCarton ? 11 : 5, select: { kind: "carton", id: c.code } });
      const stop = c.status === "picking" ? c.stops.find((s) => !s.done) : undefined;
      if (!stop) continue;
      let lamp = lampAt.get(stop.rack);
      if (!lamp) lampAt.set(stop.rack, (lamp = [0, -999, 0]));
      if (!out.some((l) => l.key === `ptl-${stop.rack}`)) out.push({ key: `ptl-${stop.rack}`, text: `${stop.code} · pick ${stop.quantity}`, at: lamp, priority: 10 });
    }
  }
  const chosen = selection?.kind === "location" ? selection.id : highlight[0];
  const a = chosen ? anchorOf(chosen) : null;
  if (chosen && a) out.push({ key: "chosen", text: chosen, at: [a.x, a.h + a.t + 1, -a.y], priority: 10 });
  return out;
}

const point = new THREE.Vector3();

export function Labels({ labels, layer, onSelect }: { labels: Label[]; layer: React.RefObject<HTMLDivElement | null>; onSelect: (s: Selection) => void }) {
  const invalidate = useThree((s) => s.invalidate);
  const nodes = useRef(new Map<string, HTMLButtonElement>());
  const ordered = useMemo(() => [...labels].sort((a, b) => b.priority - a.priority), [labels]);

  useEffect(() => {
    const host = layer.current;
    if (!host) return;
    const made = new Map<string, HTMLButtonElement>();
    for (const l of ordered) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = l.text;
      b.className = "pointer-events-auto absolute left-0 top-0 whitespace-nowrap rounded border border-slate-300 bg-white/90 px-1.5 py-0.5 text-[11px] font-medium text-slate-800 shadow-sm";
      if (l.select) b.onclick = () => onSelect(l.select!);
      else b.tabIndex = -1;
      host.appendChild(b);
      made.set(l.key, b);
    }
    nodes.current = made;
    invalidate();
    return () => { for (const b of made.values()) b.remove(); };
  }, [ordered, layer, onSelect, invalidate]);

  useFrame(({ camera, size }) => {
    const taken: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (const l of ordered) {
      const node = nodes.current.get(l.key);
      if (!node) continue;
      point.set(...l.at).project(camera);
      const x = ((point.x + 1) / 2) * size.width;
      const y = ((1 - point.y) / 2) * size.height;
      const w = l.text.length * 6.2 + 14;
      const box = { x0: x - w / 2, x1: x + w / 2, y0: y - 10, y1: y + 10 };
      const hidden = point.z > 1 || box.x0 < 0 || box.x1 > size.width || box.y0 < 0 || box.y1 > size.height
        || taken.some((t) => box.x0 < t.x1 && box.x1 > t.x0 && box.y0 < t.y1 && box.y1 > t.y0);
      node.style.display = hidden ? "none" : "";
      if (hidden) continue;
      taken.push(box);
      node.style.transform = `translate(${Math.round(box.x0)}px, ${Math.round(box.y0)}px)`;
    }
  });
  return null;
}
