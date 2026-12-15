/**
 * Plan of the warehouse from the documented coordinates (metres, ±0.2 m). One-way U flow:
 * inbound on the right, reserve at the back, pick strip in the middle, outbound on the left.
 * A static overview; the interactive digital twin is Phase 6.
 */
import Link from "next/link";
import { DOCKS, PICK_STRIP, RACK, RACK_ROWS, ZONES } from "@/config/layout";
import type { MapStats } from "@/server/map-stats";

const SITE = { minX: -16, width: 82, height: 49 };
/** SVG y grows downwards; the plan's y grows towards the back wall. */
const flip = (y: number, depth: number) => 44 - y - depth;

const ZONE_FILL: Record<string, string> = {
  RESERVE: "#f8fafc", AXIS: "#eef1f6", PICK: "#e6f6f4", INBOUND: "#eaf1fe", QUARANTINE: "#fdeaea", PACK: "#f2ecfe",
  KIT: "#f2ecfe", KITBUF: "#f7f4fe", OUTBOUND: "#e8f7ee", WING: "#fdf3e3", CHARGING: "#f1f4f8",
};

const DOCK_FILL: Record<string, string> = { Unloading: "#2563eb", Docking: "#2563eb", Documentation: "#0d9488", Delayed: "#b91c1c", Blocked: "#b91c1c", Maintenance: "#64748b" };
const ZONE_PAGE: Record<string, string> = { INBOUND: "/inbound/receiving", QUARANTINE: "/inbound/quarantine" };

/** Occupancy shade for a rack face: pale to navy. */
const rackFill = (share: number) => (share === 0 ? "#e2e8f0" : share < 0.15 ? "#bfd3f8" : share < 0.3 ? "#7ea6ef" : share < 0.6 ? "#2563eb" : "#102a43");

export function WarehouseMap({ stats }: { stats: MapStats }) {
  return (
    <figure>
      <svg viewBox={`${SITE.minX} -2 ${SITE.width} ${SITE.height}`} className="h-auto w-full" role="img" aria-label="Warehouse plan with rack occupancy and stock by zone">
        {ZONES.map((z) => (
          <Link key={z.code} href={ZONE_PAGE[z.code] ?? `/inventory?view=location&zone=${encodeURIComponent(z.name)}`} aria-label={`${z.name}: ${ZONE_PAGE[z.code] ? "open records" : "stock by location"}`}>
            <rect x={z.x} y={flip(z.y, z.depth)} width={z.width} height={z.depth} fill={ZONE_FILL[z.code] ?? "#fff"} stroke="#94a3b8" strokeWidth={0.12}>
              <title>{`${z.name}: ${stats.zones[z.code] ?? 0} occupied locations`}</title>
            </rect>
          </Link>
        ))}

        {RACK_ROWS.map((r) => {
          const occupied = stats.rows[r.row] ?? 0;
          const share = occupied / (RACK.bays * RACK.levels * RACK.positionsPerBay);
          const depth = RACK.bays * RACK.bayLength;
          return (
            <Link key={r.row} href={`/inventory?view=location&row=${r.row}`} aria-label={`Rack ${r.row}: ${occupied} of 80 positions occupied`}>
              <rect x={r.x} y={flip(RACK.startY, depth)} width={RACK.faceDepth} height={depth} fill={rackFill(share)} stroke="#475569" strokeWidth={0.08}>
                <title>{`${r.row} (${r.allocation.replace("_", " ").toLowerCase()}): ${occupied} of 80 positions occupied`}</title>
              </rect>
              {/* Upright, so that the addresses of back-to-back faces do not run together. */}
              <text
                transform={`translate(${r.x + 0.87} ${flip(RACK.startY, depth) + depth + 0.35}) rotate(-90)`}
                fontSize={0.9}
                textAnchor="end"
                fill="#172b4d"
              >
                {r.row}
              </text>
            </Link>
          );
        })}

        {/* Wire cage around the first six faces. */}
        <rect x={-0.3} y={flip(19.6, 23.4)} width={RACK_ROWS[5].x + RACK.faceDepth + 0.6} height={23.4} fill="none" stroke="#b91c1c" strokeWidth={0.2} strokeDasharray="0.8 0.5" />

        {Array.from({ length: PICK_STRIP.faces.count }, (_, i) => (
          <rect key={i} x={PICK_STRIP.faces.x + i * PICK_STRIP.faces.width} y={flip(PICK_STRIP.faces.y - 1.3, PICK_STRIP.faces.depth)} width={1.1} height={1.3} fill="#0d9488" />
        ))}
        {Array.from({ length: PICK_STRIP.cartonFlow.bays }, (_, i) => (
          <rect key={i} x={PICK_STRIP.cartonFlow.x + i * PICK_STRIP.cartonFlow.bayWidth} y={flip(10.7, 1.3)} width={PICK_STRIP.cartonFlow.bayWidth - 0.2} height={1.3} fill="#5eead4" />
        ))}

        {DOCKS.map((d) => {
          const state = stats.docks[d.code];
          return (
            <Link key={d.code} href={d.role === "Outbound" ? "/outbound" : "/yard/board"} aria-label={`Dock ${d.code}: ${state ?? "no vehicle"}`}>
              <rect x={d.x - 1.4} y={43.3} width={2.8} height={1.3} rx={0.2} fill={state ? DOCK_FILL[state] : "#102a43"}>
                <title>{`${d.code} ${d.role}: ${state ?? "no vehicle"}`}</title>
              </rect>
              <text x={d.x} y={46.2} fontSize={1.3} textAnchor="middle" fill="#172b4d" fontWeight={600}>
                {d.code}
              </text>
              {state && <circle cx={d.x + 1.4} cy={43.3} r={0.45} fill={DOCK_FILL[state]} stroke="#fff" strokeWidth={0.15} />}
            </Link>
          );
        })}

        {/* Inbound staging, 7 lanes of 3, filled where a pallet stands. */}
        <Link href="/inbound/receiving" aria-label={`Inbound staging: ${stats.staging.length} of 21 positions occupied`}>
          {Array.from({ length: 21 }, (_, i) => {
            const lane = Math.floor(i / 3);
            const code = `IN-S${lane + 1}-${(i % 3) + 1}`;
            return (
              <rect key={code} x={46.2 + lane * 1.5} y={flip(2.2 + (i % 3) * 1.4, 1.2)} width={1.2} height={1.2} fill={stats.staging.includes(code) ? "#2563eb" : "#fff"} stroke="#475569" strokeWidth={0.1}>
                <title>{`${code}: ${stats.staging.includes(code) ? "occupied" : "empty"}`}</title>
              </rect>
            );
          })}
          <text x={51} y={flip(6.8, 0)} fontSize={1} textAnchor="middle" fill="#172b4d">
            {stats.staging.length}/21 staged · {stats.awaitingQc} at QC
          </text>
        </Link>
        <Link href="/inbound/quarantine" aria-label={`Quarantine: ${stats.quarantine} holding units`}>
          <text x={63} y={flip(1.6, 0)} fontSize={1.6} textAnchor="middle" fill="#b91c1c" fontWeight={700}>
            {stats.quarantine}
            <title>{`${stats.quarantine} holding units in quarantine`}</title>
          </text>
        </Link>
        {stats.moving > 0 && (
          <Link href="/inbound/putaway" aria-label={`${stats.moving} put-away movements under way`}>
            <text x={55} y={flip(17, 0)} fontSize={1.1} textAnchor="middle" fill="#2563eb" fontWeight={700}>
              ↑ {stats.moving} put-away under way
            </text>
          </Link>
        )}

        {/* Outbound staging, 8 lanes of 4, filled where a pallet stands. */}
        <Link href="/outbound/staging" aria-label={`Outbound staging: ${stats.outbound.staging.length} of 32 positions occupied`}>
          {Array.from({ length: 32 }, (_, i) => {
            const lane = Math.floor(i / 4);
            const code = `OUT-S${lane + 1}-${(i % 4) + 1}`;
            const used = stats.outbound.staging.includes(code);
            return (
              <rect key={code} x={0.9 + lane * 1.7} y={flip(1.3 + (i % 4) * 1.35, 1.1)} width={1.3} height={1.1} fill={used ? "#16a34a" : "#fff"} stroke="#475569" strokeWidth={0.1}>
                <title>{`${code}: ${used ? "occupied" : "empty"}`}</title>
              </rect>
            );
          })}
        </Link>

        {/* Work in the pick, packing and kitting areas now. */}
        <g fontSize={0.95} fontWeight={700} textAnchor="middle" fill="#0f766e">
          <Link href="/picking/line"><text x={14.5} y={flip(9, 0)}>{stats.outbound.facePicks} carton picks</text></Link>
          <Link href="/picking/line"><text x={30} y={flip(9, 0)}>{stats.outbound.flowPicks} loose picks · {stats.outbound.lanesEmpty} empty</text></Link>
          <Link href="/replenishment/tasks"><text x={46} y={flip(15.5, 0)} fill="#7c3aed">↻ {stats.outbound.refills} refills</text></Link>
          <Link href="/picking/wire"><text x={8} y={flip(31, 0)} fill="#b91c1c">{stats.outbound.wirePicks} coil picks</text></Link>
          <Link href="/packing/station"><text x={41} y={flip(3.5, 0)} fill="#6d28d9">{stats.outbound.cartons} to pack</text></Link>
          <Link href="/packing/kitting"><text x={31} y={flip(3.5, 0)} fill="#6d28d9">{stats.outbound.kitting} kits</text></Link>
          <Link href="/packing/kitting"><text x={20} y={flip(3.5, 0)} fill="#6d28d9">{stats.outbound.buffer}/7 shelves</text></Link>
        </g>

        {/* The one-way flow. */}
        <path d="M 58 39 L 62 39 L 62 29.5 L 7 29.5 L 7 41.5" fill="none" stroke="#d97706" strokeWidth={0.45} strokeDasharray="1.2 0.8" markerEnd="url(#flow-arrow)" />
        <defs>
          <marker id="flow-arrow" markerWidth="4" markerHeight="4" refX="2" refY="2" orient="auto">
            <path d="M0 0 4 2 0 4z" fill="#d97706" />
          </marker>
        </defs>

        <g fontSize={1.35} fill="#172b4d" fontWeight={600} textAnchor="middle" pointerEvents="none">
          <text x={56} y={35.6}>Inbound</text>
          <text x={7.5} y={36.6}>Outbound</text>
          <text x={41} y={37.5}>Packing</text>
          <text x={31} y={37.5}>Kitting</text>
          <text x={20} y={37.5}>Kit buffer</text>
          <text x={-7.5} y={20}>Wing / RTV</text>
          <text x={55} y={32.8}>Pick strip</text>
          <text x={32} y={0}>Reserve racking · wire cage R01–R06</text>
        </g>
      </svg>
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>Rack shade = positions occupied:</span>
        {[["0%", 0], ["<15%", 0.1], ["<30%", 0.2], ["<60%", 0.4], ["60%+", 0.8]].map(([label, share]) => (
          <span key={label} className="flex items-center gap-1">
            <span className="size-3 rounded-sm border" style={{ background: rackFill(share as number) }} aria-hidden />
            {label}
          </span>
        ))}
        <span>Dashed orange: one-way material flow.</span>
        <span>Dock colour: blue busy or loading, teal documents, red delayed or blocked. Green squares: staged outbound pallets. Figure by I3: quarantine holds. Select any of them for records.</span>
      </figcaption>
    </figure>
  );
}
