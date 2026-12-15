"use client";

/** The day plan as a timeline. Blocks can be dragged, or moved with the buttons under the chart. */
import { useState, useTransition } from "react";
import { Toast } from "@/components/forms";
import type { ActionState } from "@/server/actions";
import { moveAssignment } from "@/server/analytics/actions";

export interface GanttRow { user: string; name: string; conflicts: string[]; blocks: { index: number; label: string; startMin: number; endMin: number; rest: boolean; equipment: string | null }[] }

const FROM = 6 * 60;
const TO = 18 * 60;
const pct = (min: number) => ((min - FROM) / (TO - FROM)) * 100;
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const COLOUR: Record<string, string> = { Break: "#94a3b8" };
const palette = ["#2563eb", "#0d9488", "#b45309", "#7c3aed", "#475569", "#be185d", "#4d7c0f", "#0369a1"];
const colourOf = (label: string) => COLOUR[label] ?? palette[[...label].reduce((n, c) => n + c.charCodeAt(0), 0) % palette.length];

export function Gantt({ day, rows, editable }: { day: string; rows: GanttRow[]; editable: boolean }) {
  const [state, setState] = useState<ActionState>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const move = (index: number, startMin: number, userCode?: string) => start(async () => setState(await moveAssignment({ day, index, startMin, userCode })));
  const chosen = rows.flatMap((r) => r.blocks.map((b) => ({ ...b, user: r.user }))).find((b) => b.index === selected);
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <div className="min-w-[46rem]">
          <div className="ml-44 flex text-[11px] text-muted-foreground" aria-hidden>
            {Array.from({ length: 12 }, (_, i) => <span key={i} className="flex-1">{6 + i}:00</span>)}
          </div>
          {rows.map((r) => (
            <div key={r.user} className="flex items-center border-t py-0.5">
              <div className="w-44 shrink-0 truncate pr-2 text-xs" title={r.conflicts.join(" ")}>
                {r.conflicts.length > 0 && <span aria-label={`${r.conflicts.length} problems`} className="mr-1 text-tone-warning-fg">▲{r.conflicts.length}</span>}
                {r.name} <span className="text-muted-foreground">{r.user}</span>
              </div>
              <div
                className="relative h-7 flex-1 rounded bg-muted/50"
                onDragOver={(e) => editable && e.preventDefault()}
                onDrop={(e) => {
                  if (!editable) return;
                  e.preventDefault();
                  const [index, offset] = e.dataTransfer.getData("text/plain").split(":").map(Number);
                  const box = e.currentTarget.getBoundingClientRect();
                  move(index, FROM + ((e.clientX - box.left - offset) / box.width) * (TO - FROM), r.user);
                }}
              >
                {r.blocks.map((b) => (
                  <button
                    key={b.index}
                    type="button"
                    draggable={editable && !pending}
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", `${b.index}:${e.clientX - e.currentTarget.getBoundingClientRect().left}`)}
                    onClick={() => setSelected(b.index)}
                    aria-pressed={selected === b.index}
                    title={`${b.label} ${hhmm(b.startMin)}–${hhmm(b.endMin)}${b.equipment ? ` · ${b.equipment}` : ""}`}
                    className={`absolute top-0.5 bottom-0.5 overflow-hidden rounded px-1 text-left text-[11px] whitespace-nowrap text-white ${selected === b.index ? "ring-2 ring-foreground" : ""} ${b.rest ? "opacity-80" : ""}`}
                    style={{ left: `${pct(b.startMin)}%`, width: `${pct(b.endMin) - pct(b.startMin)}%`, background: colourOf(b.label) }}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
      {editable ? (
        <div className="flex flex-wrap items-center gap-2 text-sm print:hidden">
          {chosen ? (
            <>
              <span><b>{chosen.user}</b> · {chosen.label} {hhmm(chosen.startMin)}–{hhmm(chosen.endMin)}</span>
              {[-30, -15, 15, 30].map((d) => <button key={d} type="button" disabled={pending} className="rounded-md border px-2 py-0.5 text-xs hover:bg-muted" onClick={() => move(chosen.index, chosen.startMin + d)}>{d > 0 ? `+${d}` : d} min</button>)}
              <label className="text-xs">Give to{" "}
                <select className="field h-7 text-xs" value={chosen.user} disabled={pending} onChange={(e) => move(chosen.index, chosen.startMin, e.target.value)}>
                  {rows.map((r) => <option key={r.user} value={r.user}>{r.name} ({r.user})</option>)}
                </select>
              </label>
            </>
          ) : <span className="text-xs text-muted-foreground">Drag a block, or select it to move it with buttons. A change is checked before it is saved and recorded in the audit log.</span>}
          {pending && <span className="text-xs">Checking…</span>}
        </div>
      ) : <p className="text-xs text-muted-foreground">Your role can read the plan but not change it.</p>}
      <Toast state={state} />
    </div>
  );
}
