"use client";

/** One rack face seen from its aisle: 5 levels of 8 sections of 2 pallet positions. */
import { useState } from "react";
import { paintOf, type LayerKey, type LocationState } from "@/domain/twin";

export function Elevation({ face, stock, layer, selected, onPick, level, onLevel }: {
  face: string;
  stock: Map<string, LocationState>;
  layer: LayerKey;
  selected: string | null;
  onPick: (code: string) => void;
  level: number | null;
  onLevel: (n: number | null) => void;
}) {
  const [section, setSection] = useState(0);
  const [position, setPosition] = useState(0);
  const [sku, setSku] = useState("");
  const code = (s: number, l: number, p: number) => `${face}-S0${s}-L0${l}-P0${p}`;
  let occupied = 0;
  for (let s = 1; s <= 8; s++) for (let l = 1; l <= 5; l++) for (let p = 1; p <= 2; p++) {
    const x = stock.get(code(s, l, p));
    if (x && x.pieces + x.coils > 0) occupied++;
  }
  const skus = new Set([...stock.values()].filter((l) => l.code.startsWith(`${face}-`)).flatMap((l) => l.skus));

  return (
    <section aria-label={`Elevation of rack face ${face}`} className="space-y-2">
      <p className="text-sm">
        <b className="tabular-nums">{occupied}</b> of 80 positions occupied, <b className="tabular-nums">{80 - occupied}</b> without stock. {skus.size} products.
      </p>
      <div className="flex flex-wrap gap-2 text-xs">
        <label>Level <select className="field h-7 px-1 text-xs" value={level ?? 0} onChange={(e) => onLevel(Number(e.target.value) || null)}><option value={0}>All</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <label>Section <select className="field h-7 px-1 text-xs" value={section} onChange={(e) => setSection(Number(e.target.value))}><option value={0}>All</option>{[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <label>Position <select className="field h-7 px-1 text-xs" value={position} onChange={(e) => setPosition(Number(e.target.value))}><option value={0}>Both</option><option value={1}>1</option><option value={2}>2</option></select></label>
        <label>Product <select className="field h-7 max-w-36 px-1 text-xs" value={sku} onChange={(e) => setSku(e.target.value)}><option value="">All</option>{[...skus].sort().map((s) => <option key={s}>{s}</option>)}</select></label>
      </div>
      <table className="w-full table-fixed border-separate border-spacing-0.5 text-[10px]">
        <thead>
          <tr><th className="w-7"><span className="sr-only">Level</span></th>{[1, 2, 3, 4, 5, 6, 7, 8].map((s) => <th key={s} className="font-normal text-muted-foreground">S{s}</th>)}</tr>
        </thead>
        <tbody>
          {[5, 4, 3, 2, 1].map((l) => (
            <tr key={l}>
              <th className="font-normal text-muted-foreground">L{l}</th>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                <td key={s}>
                  <div className="flex gap-px">
                    {[1, 2].map((p) => {
                      const c = code(s, l, p);
                      const x = stock.get(c);
                      const full = !!x && x.pieces + x.coils > 0;
                      const paint = x ? paintOf(layer, x) : null;
                      const off = (level && l !== level) || (section && s !== section) || (position && p !== position) || (sku && !x?.skus.includes(sku));
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => onPick(c)}
                          aria-label={`${c}: ${full ? `${x.skus.join(", ")}` : (paint?.label ?? "empty")}`}
                          aria-pressed={selected === c}
                          title={`${c} · ${full ? x.skus.join(", ") : (paint?.label ?? "Empty")}`}
                          className={`h-5 flex-1 rounded-sm border ${selected === c ? "border-2 border-teal" : "border-slate-300"} ${off ? "opacity-20" : ""}`}
                          style={{ background: paint?.colour ?? (full ? "#d9b77c" : "#ffffff") }}
                        />
                      );
                    })}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
