"use client";

/** The top-down plan. Same records, positions, layers and selection as the 3D view. */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { anchorOf, CONVEYOR_PATH, DOCKS, FACE_X, faceCodes, GATES, RACK_FACES, RESERVE, SITE, ZONES } from "@/domain/spatial";
import { along, equipmentColour, pathLength, FLOW_COLOUR, FLOW_ROUTES, NETWORK, paintOf, queueColour, type LocationState, isAnalytic } from "@/domain/twin";
import { cartonTargets, connectors, vehiclePlaces, workerColour, workerPlaces } from "./scene/actors";
import { STATUS } from "./validation-panel";
import type { CameraRequest, SceneProps } from "./types";

/** Which paint wins when several positions share one cell of the plan. */
const WEIGHT: Record<string, number> = { Critical: 9, Emergency: 9, Disputed: 8, Damaged: 8, Held: 7, Quarantined: 7, Blocked: 6, "Below minimum": 6 };

type Box = [number, number, number, number];

/** The part of the site a camera request is about, kept to the screen's proportions by the browser. */
function boxFor(c: CameraRequest, level: SceneProps["level"]): Box {
  const span = level === "site" ? 112 : c.distance * 1.35;
  const h = level === "site" ? 92 : span * 0.75;
  return [c.target[0] - span / 2, -c.target[1] - h / 2, span, h];
}

const Cell = memo(function Cell({ x, y, w, h, fill, opacity, onClick, title }: { x: number; y: number; w: number; h: number; fill: string; opacity: number; onClick: () => void; title: string }) {
  return (
    <rect x={x} y={y} width={w} height={h} fill={fill} fillOpacity={opacity} stroke="#94a3b8" strokeWidth={0.07} onClick={onClick} className="cursor-pointer">
      <title>{title}</title>
    </rect>
  );
});

export default function Plan2D(props: SceneProps) {
  const { snapshot, stock, layer, level, selection, onSelect, highlight, movers, clock, animating, labels, camera, levelShown, validation, transit, match } = props;
  const [view, setView] = useState<Box>(() => boxFor(camera, level));
  const [seen, setSeen] = useState(camera.n);
  if (seen !== camera.n) {
    setSeen(camera.n);
    setView(boxFor(camera, level));
  }
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [now, setNow] = useState(0);

  // Re-draw while something is moving; otherwise the plan is still.
  useEffect(() => {
    if (!animating || !movers.length) return;
    let frame = 0;
    const tick = () => {
      setNow(clock.current.t);
      if (movers.some((m) => clock.current.t < m.born + m.duration * 1.25)) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animating, movers, clock]);

  useEffect(() => {
    const node = svg.current;
    if (!node) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      setView(([x, y, w, h]) => {
        const nw = Math.min(160, Math.max(10, w * k));
        const f = nw / w;
        const r = node.getBoundingClientRect();
        const px = x + ((e.clientX - r.left) / r.width) * w;
        const py = y + ((e.clientY - r.top) / r.height) * h;
        return [px - (px - x) * f, py - (py - y) * f, nw, h * f];
      });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, []);

  const maxPicks = useMemo(() => snapshot.locations.reduce((n, l) => Math.max(n, l.picks), 0), [snapshot]);

  /* Reserve: one cell per face and section, carrying its levels and two positions. */
  const cells = useMemo(() => {
    const sectionDepth = (RESERVE.y1 - RESERVE.y0) / 8;
    return RACK_FACES.flatMap((f, i) =>
      Array.from({ length: 8 }, (_, s) => {
        const codes = faceCodes(f.face).filter((c) => c.slice(4, 7) === `S0${s + 1}` && (!levelShown || c.slice(8, 11) === `L0${levelShown}`));
        const states = codes.filter((c) => !match || match.has(c)).map((c) => stock.get(c)).filter((l): l is LocationState => !!l);
        const filled = states.filter((l) => l.pieces + l.coils > 0).length;
        const paints = states.flatMap((l) => paintOf(layer, l, maxPicks) ?? []);
        const top = paints.sort((a, b) => (WEIGHT[b.label] ?? 1) - (WEIGHT[a.label] ?? 1))[0];
        return {
          id: f.face, x: FACE_X[i] - RESERVE.faceWidth / 2, y: -(RESERVE.y0 + (s + 1) * sectionDepth), w: RESERVE.faceWidth, h: sectionDepth,
          fill: top?.colour ?? (filled ? "#d9b77c" : "#ffffff"),
          opacity: top ? Math.max(0.45, paints.length / codes.length) : filled ? 0.3 + 0.7 * (filled / codes.length) : 1,
          title: `${f.face} section ${s + 1}: ${filled} of ${codes.length} positions occupied`,
        };
      }),
    );
  }, [stock, layer, levelShown, maxPicks, match]);

  const small = useMemo(
    () => snapshot.locations.flatMap((l) => {
      if (l.type === "RESERVE") return [];
      const a = anchorOf(l.code);
      // Carton lanes are stacked in levels, which a plan shows as one strip: the bottom level.
      if (!a || (l.type === "CARTON_LANE" && a.h > 1) || (match && !match.has(l.code))) return [];
      const paint = paintOf(layer, l, maxPicks);
      const filled = l.pieces + l.coils > 0 && !transit.hidden.has(l.code);
      return paint || filled ? [{ code: l.code, a, fill: paint?.colour ?? "#d9b77c", label: paint?.label ?? "Stock" }] : [];
    }),
    [snapshot, layer, maxPicks, transit.hidden, match],
  );

  const tint = (code: string) => {
    if (layer === "bottlenecks") {
      const z = snapshot.zones.find((x) => x.code === code);
      return z ? queueColour(z) : null;
    }
    if (layer === "exceptions") {
      const e = snapshot.exceptions.filter((x) => x.zone === code);
      return e.some((x) => x.severity === "critical") ? "#c0392b" : e.some((x) => x.severity === "high") ? "#e07b24" : e.length ? "#e8b931" : null;
    }
    if (isAnalytic(layer)) return snapshot.zoneMetrics?.[layer].find((z) => z.code === code)?.colour ?? null;
    if (layer === "reverse" && ["RETURNS", "QUARANTINE", "WING"].includes(code)) return "#94a3b8";
    return selection?.kind === "zone" && selection.id === code ? "#0d9488" : null;
  };

  const unit = view[2] / 90;
  const marks = [...highlight, ...(selection?.kind === "location" ? [selection.id] : [])].flatMap((c) => anchorOf(c) ?? []);

  return (
    <svg
      ref={svg}
      viewBox={view.join(" ")}
      preserveAspectRatio="xMidYMid meet"
      className="h-full w-full touch-none select-none bg-[#e9eef4]"
      data-testid="twin-2d"
      role="img"
      aria-label="Top-down plan of the warehouse. Reserve back, inbound front right, outbound front left."
      onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY }; }}
      onPointerUp={() => { drag.current = null; }}
      onPointerLeave={() => { drag.current = null; }}
      onPointerMove={(e) => {
        if (!drag.current || !svg.current) return;
        const scale = Math.max(view[2] / svg.current.clientWidth, view[3] / svg.current.clientHeight);
        const dx = (e.clientX - drag.current.x) * scale;
        const dy = (e.clientY - drag.current.y) * scale;
        drag.current = { x: e.clientX, y: e.clientY };
        setView(([x, y, w, h]) => [x - dx, y - dy, w, h]);
      }}
    >
      <rect x={SITE.x0} y={-SITE.y1} width={SITE.x1 - SITE.x0} height={SITE.y1 - SITE.y0} fill="#dbe7d3" stroke="#64748b" strokeWidth={0.3} />
      <rect x={-38} y={4.5} width={66} height={37} fill="#e2e8f0" />
      <rect x={-37.5} y={-39.5} width={65.5} height={44} fill="#f8fafc" stroke="#334155" strokeWidth={0.4} />
      <rect x={-50.2} y={-39.3} width={14.75} height={43.9} fill="#f8fafc" stroke="#334155" strokeWidth={0.4} />

      {ZONES.map((z) => {
        const colour = tint(z.code);
        return (
          <rect key={z.code} x={z.x0} y={-z.y1} width={z.x1 - z.x0} height={z.y1 - z.y0} rx={0.4}
            fill={colour ?? "#ffffff"} fillOpacity={colour ? 0.5 : 0.35} stroke="#94a3b8" strokeWidth={0.12} strokeDasharray={z.confidence === "provisional" ? "1 0.6" : undefined}
            style={props.show.zones ? { stroke: z.confidence === "provisional" ? "#b45309" : "#0f172a", strokeWidth: 0.25 } : undefined}
            className="cursor-pointer" onClick={() => onSelect({ kind: "zone", id: z.code })}>
            <title>{z.name}</title>
          </rect>
        );
      })}

      {cells.map((c) => (
        <Cell key={`${c.id}${c.y}`} {...c} onClick={() => onSelect({ kind: "face", id: c.id })} />
      ))}
      {selection?.kind === "face" && (
        <rect x={FACE_X[Number(selection.id.slice(1)) - 1] - 1.2} y={-RESERVE.y1 - 0.2} width={2.4} height={RESERVE.y1 - RESERVE.y0 + 0.4} fill="none" stroke="#0d9488" strokeWidth={0.45} />
      )}

      <polyline points={CONVEYOR_PATH.map((p) => `${p.x},${-p.y}`).join(" ")} fill="none" stroke={snapshot.conveyor.available ? "#475569" : "#c0392b"} strokeWidth={0.9} />
      {cartonTargets(snapshot.cartons).map((c) => {
        const p = along(CONVEYOR_PATH, c.target / pathLength(CONVEYOR_PATH));
        return <rect key={c.code} x={p.x - 0.35} y={-p.y - 0.35} width={0.7} height={0.7} fill="#c8964b" className="cursor-pointer" onClick={() => onSelect({ kind: "carton", id: c.code })}><title>{c.code}</title></rect>;
      })}

      {small.map(({ code, a, fill, label }) => (
        <rect key={code} x={a.x - a.w / 2} y={-a.y - a.d / 2} width={a.w} height={a.d} fill={fill} stroke="#475569" strokeWidth={0.06} className="cursor-pointer" onClick={() => onSelect({ kind: "location", id: code })}>
          <title>{`${code}: ${label}`}</title>
        </rect>
      ))}
      {snapshot.staged.map((s) => {
        const a = anchorOf(s.position);
        return a && s.ready && !transit.hidden.has(s.position) ? (
          <rect key={s.position} x={a.x - a.w / 2} y={-a.y - a.d / 2} width={a.w} height={a.d} fill="#d9b77c" stroke="#475569" strokeWidth={0.08} className="cursor-pointer" onClick={() => onSelect({ kind: "staged", id: s.position })}>
            <title>{`${s.position}: ${s.unit}`}</title>
          </rect>
        ) : null;
      })}

      {DOCKS.map((d) => (
        <rect key={d.code} x={d.x - 1.5} y={3.9} width={3} height={0.9} fill="#334155" className="cursor-pointer" onClick={() => onSelect({ kind: "location", id: `DOCK-${d.code}` })}><title>{`Dock ${d.code}`}</title></rect>
      ))}
      {vehiclePlaces(snapshot.vehicles).map((v) => {
        const length = v.direction === "outbound" ? 7.4 : 15.3;
        return (
          <g key={v.id} className="cursor-pointer" onClick={() => onSelect({ kind: "vehicle", id: v.id })}>
            <rect x={v.x - 1.8} y={-v.y - length / 2} width={3.6} height={length} rx={0.4} fill={v.direction === "outbound" ? "#f08a24" : v.direction === "return" ? "#64748b" : "#2563eb"} />
            <title>{`${v.plate}: ${v.state}`}</title>
          </g>
        );
      })}

      {(layer === "flow" || props.show.flow) && FLOW_ROUTES.map((r) => (
        <polyline key={r.label} points={r.points.map((p) => `${p.x},${-p.y}`).join(" ")} fill="none" stroke={FLOW_COLOUR[r.flow]} strokeWidth={0.55} strokeDasharray="2 0.7"><title>{r.label}</title></polyline>
      ))}

      {snapshot.equipment.filter((e) => e.model || layer === "equipment").map((e) => (
        <g key={e.code} className="cursor-pointer" onClick={() => onSelect({ kind: "equipment", id: e.code })}>
          <rect x={e.at.x - 0.8} y={-e.at.y - 0.8} width={1.6} height={1.6} fill={layer === "equipment" ? equipmentColour(e.status) : "#f2b705"} stroke={selection?.kind === "equipment" && selection.id === e.code ? "#0d9488" : "#475569"} strokeWidth={selection?.kind === "equipment" && selection.id === e.code ? 0.5 : 0.15} />
          <title>{`${e.code}: ${e.status}`}</title>
        </g>
      ))}
      {(layer === "workforce" || layer === "equipment") && connectors(snapshot).map((c) => (
        <line key={c.id} x1={c.from.x} y1={-c.from.y} x2={c.to.x} y2={-c.to.y} stroke="#0d9488" strokeWidth={0.2} strokeDasharray="0.6 0.4" />
      ))}
      {workerPlaces(snapshot.workers).map((p) => (
        <g key={p.id} className="cursor-pointer" onClick={() => onSelect({ kind: "worker", id: p.id })}>
          <circle cx={p.x} cy={-p.y} r={0.7} fill={workerColour(p.worker.status)} stroke="#fff" strokeWidth={0.15} />
          <title>{`${p.worker.label}: ${p.worker.task}`}</title>
        </g>
      ))}

      {layer === "exceptions" && snapshot.exceptions.flatMap((e) => {
        const a = e.location ? anchorOf(e.location) : null;
        return a ? [<path key={e.id} d={`M ${a.x} ${-a.y - 1.4} l 1.2 2.1 h -2.4 z`} fill="#c0392b" className="cursor-pointer" onClick={() => onSelect({ kind: "exception", id: e.id })}><title>{e.title}</title></path>] : [];
      })}

      {movers.map((m) => {
        const t = (now - m.born) / m.duration;
        if (t > 1.25 || (m.handling && t > 1)) return null;
        const job = m.handling?.at(now - m.born);
        const p = job ? job.machine : along(m.path, t);
        return (
          <g key={m.id}>
            <polyline points={m.path.map((q) => `${q.x},${-q.y}`).join(" ")} fill="none" stroke={m.colour} strokeWidth={0.3} strokeDasharray="0.9 0.5" />
            <circle cx={p.x} cy={-p.y} r={0.85} fill={m.colour} stroke="#fff" strokeWidth={0.2}><title>{m.label}</title></circle>
            {job && now - m.born < m.handling!.placedAt && <rect x={job.load.x - 0.55} y={-job.load.y - 0.6} width={1.1} height={1.2} fill="#d9b77c" stroke="#8a6a45" strokeWidth={0.1} />}
          </g>
        );
      })}

      {validation && (
        <g data-testid="validation-overlay">
          {validation.zones && ZONES.map((z) => <rect key={z.code} x={z.x0} y={-z.y1} width={z.x1 - z.x0} height={z.y1 - z.y0} fill="none" stroke={z.confidence === "provisional" ? STATUS.provisional.colour : "#0f172a"} strokeWidth={0.2} style={{ pointerEvents: "none" }} />)}
          {validation.paths && NETWORK.map(([a, b], i) => <line key={i} x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke="#0891b2" strokeWidth={0.25} style={{ pointerEvents: "none" }} />)}
          {validation.paths && validation.report.routes.map((r) => <polyline key={r.name} points={r.points.map((p) => `${p.x},${-p.y}`).join(" ")} fill="none" stroke={STATUS.invalid.colour} strokeWidth={0.4}><title>{`${r.name}: ${r.crosses.join(", ")}`}</title></polyline>)}
          {/* A plan shows one height: the chosen level of the racks, the bottom level otherwise. */}
          {Object.entries(validation.report.status).map(([code, status]) => {
            const a = anchorOf(code);
            if (!a || (/^R\d\d-/.test(code) ? a.h !== RESERVE.levelZ[(levelShown ?? 1) - 1] : a.h > 1)) return null;
            return (
              <g key={code} className="cursor-pointer" onClick={() => onSelect({ kind: "location", id: code })}>
                {validation.volumes && <rect x={a.x - a.w / 2} y={-a.y - a.d / 2} width={a.w} height={a.d} fill="transparent" stroke={STATUS[status].colour} strokeWidth={0.1} />}
                {validation.anchors && <circle cx={a.x} cy={-a.y} r={0.22} fill={STATUS[status].colour} />}
                <title>{`${code}: ${STATUS[status].label}`}</title>
              </g>
            );
          })}
        </g>
      )}

      {marks.map((a) => (
        <rect key={a.code} x={a.x - a.w / 2 - 0.3} y={-a.y - a.d / 2 - 0.3} width={a.w + 0.6} height={a.d + 0.6} fill="none" stroke="#0d9488" strokeWidth={0.45} />
      ))}

      {labels && (
        <g fontSize={Math.max(0.9, Math.min(2.4, unit * 1.25))} fill="#0f172a" textAnchor="middle" style={{ pointerEvents: "none" }} paintOrder="stroke" stroke="#ffffff" strokeWidth={0.35}>
          {ZONES.filter((z) => (level === "site" ? ["RESERVE", "WING", "YARD", "OFFICE", "PARKING"].includes(z.code) : ["RESERVE", "AXIS", "PICK", "PACK", "OUTBOUND", "INBOUND", "QUARANTINE", "WING", "YARD", "CHARGING"].includes(z.code))).map((z) => (
            <text key={z.code} x={(z.x0 + z.x1) / 2} y={z.code === "RESERVE" ? -z.y1 - 0.5 : -(z.y0 + z.y1) / 2}>{z.name}</text>
          ))}
          {level !== "site" && RACK_FACES.map((f, i) => (i % (view[2] > 60 ? 2 : 1) === 0 ? <text key={f.face} x={FACE_X[i]} y={-RESERVE.y0 + 1.3} fontSize={0.95}>{f.face}</text> : null))}
          {Object.entries(GATES).map(([k, g]) => <text key={k} x={g.x} y={-g.y - 1}>Gate {k.slice(1)}</text>)}
          {level !== "site" && DOCKS.map((d) => <text key={d.code} x={d.x} y={6.4}>{d.code}</text>)}
        </g>
      )}
    </svg>
  );
}
