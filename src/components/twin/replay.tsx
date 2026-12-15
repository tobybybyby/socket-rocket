"use client";

/** Historical replay controls. Read-only: stock is rebuilt from the ledger. */
import { AlertTriangle, ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { ask } from "./types";
import { EVENT_CATEGORIES, type EventCategory } from "@/domain/events";
import { Button } from "@/components/ui/button";
import type { Replay } from "@/server/twin/records";

export interface ReplayState {
  data: Replay;
  /** Number of movements applied. */
  at: number;
  playing: boolean;
}

const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function ReplayBar({ clock, speed, state, onState, onExit, onMark }: {
  clock: string;
  speed: number;
  state: ReplayState | null;
  onState: (s: ReplayState | null) => void;
  onExit: () => void;
  onMark: (location: string) => void;
}) {
  const [from, setFrom] = useState(() => local(new Date(Date.parse(clock) - 24 * 3_600_000)));
  const [to, setTo] = useState(() => local(new Date(clock)));
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [category, setCategory] = useState<EventCategory | "">("");
  const [mark, setMark] = useState<{ at: string; title: string } | null>(null);

  const load = async () => {
    setBusy(true);
    setMessage(null);
    const r = await ask(`/api/twin/replay?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`);
    setBusy(false);
    if (!r.ok) return setMessage(await r.text());
    const data: Replay = await r.json();
    if (!data.events.length) setMessage("No movement was recorded in that period. The stock shown is as it stood at the start.");
    onState({ data, at: 0, playing: false });
  };

  useEffect(() => {
    if (!state?.playing) return;
    const timer = setTimeout(() => {
      const at = Math.min(state.data.events.length, state.at + 1);
      onState({ ...state, at, playing: at < state.data.events.length });
    }, 1200 / speed);
    return () => clearTimeout(timer);
  });

  const events = state?.data.events ?? [];
  const current = state && state.at > 0 ? events[state.at - 1] : null;
  const move = (at: number) => {
    setMark(null);
    setMessage(null);
    if (state) onState({ ...state, at: Math.min(events.length, Math.max(0, at)), playing: false });
  };
  const marks = state?.data.marks ?? [];
  const chosen = category ? marks.filter((m) => m.category === category) : marks;
  const time = mark?.at ?? current?.at ?? state?.data.from ?? "";
  const jump = (direction: 1 | -1) => {
    if (!state) return;
    if (!chosen.length) return setMessage(`No ${category ? EVENT_CATEGORIES[category].label.toLowerCase() : "events"} recorded in this period.`);
    const here = mark ? chosen.indexOf(mark as (typeof chosen)[number]) : -1;
    const next = here >= 0 ? chosen[(here + direction + chosen.length) % chosen.length]
      : direction > 0 ? (chosen.find((m) => m.at > time) ?? chosen[0]) : ([...chosen].reverse().find((m) => m.at < time) ?? chosen.at(-1)!);
    move(events.filter((e) => e.at <= next.at).length);
    setMark(next);
    if ("location" in next && next.location) onMark(next.location as string);
  };
  const start = state ? Date.parse(state.data.from) : 0;
  const span = state ? Math.max(1, Date.parse(state.data.to) - start) : 1;
  const atDocks = state ? state.data.docked.filter((d) => d.from <= time && (!d.to || d.to > time)) : [];

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Historical replay">
      <label>From <input type="datetime-local" className="field h-7 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>To <input type="datetime-local" className="field h-7 text-xs" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <Button size="sm" onClick={load} disabled={busy}>{busy ? "Loading…" : "Load period"}</Button>
      {state && (
        <>
          <Button size="icon-sm" variant="outline" aria-label="Step backward" onClick={() => move(state.at - 1)}><ChevronLeft aria-hidden /></Button>
          <Button size="icon-sm" variant="outline" aria-label={state.playing ? "Pause replay" : "Play replay"} onClick={() => onState({ ...state, playing: !state.playing, at: state.at >= events.length ? 0 : state.at })}>
            {state.playing ? <Pause aria-hidden /> : <Play aria-hidden />}
          </Button>
          <Button size="icon-sm" variant="outline" aria-label="Step forward" onClick={() => move(state.at + 1)}><ChevronRight aria-hidden /></Button>
          <Button size="icon-sm" variant="outline" aria-label="Reset to the start of the period" onClick={() => move(0)}><RotateCcw aria-hidden /></Button>
          <select className="field h-7 text-xs" aria-label="Event type" value={category} onChange={(e) => { setCategory(e.target.value as EventCategory | ""); setMark(null); setMessage(null); }}>
            <option value="">All events ({marks.length})</option>
            {Object.entries(EVENT_CATEGORIES).map(([key, c]) => {
              const count = marks.filter((m) => m.category === key).length;
              return <option key={key} value={key}>{c.label} ({count || "none recorded"})</option>;
            })}
          </select>
          <Button size="sm" variant="outline" onClick={() => jump(-1)}><ChevronLeft aria-hidden /> Previous event</Button>
          <Button size="sm" variant="outline" onClick={() => jump(1)}><AlertTriangle aria-hidden /> Next event</Button>
          <input type="range" aria-label="Replay position" className="min-w-40 flex-1" min={0} max={events.length} value={state.at} onChange={(e) => move(Number(e.target.value))} />
          <span className="tabular-nums">{state.at} of {events.length} movements{state.data.truncated ? " (first part of the period)" : ""}</span>
          <div className="relative h-2 w-full rounded bg-muted" role="img" aria-label={`Timeline with ${chosen.length} event markers`}>
            {chosen.slice(0, 400).map((m, i) => (
              <span key={i} title={m.title} className="absolute top-0 h-2 w-0.5" style={{ left: `${((Date.parse(m.at) - start) / span) * 100}%`, background: EVENT_CATEGORIES[m.category].colour }} />
            ))}
          </div>
        </>
      )}
      <Button size="sm" variant="outline" onClick={onExit}>Return to live</Button>
      <p className="w-full text-muted-foreground" aria-live="polite">
        {message ?? (mark ? `Recorded event · ${new Date(mark.at).toLocaleString("en-GB")} · ${mark.title}` : current ? `${new Date(current.at).toLocaleString("en-GB")} · ${current.type.toLowerCase().replaceAll("_", " ")} · ${current.quantity} ${current.uom} of ${current.sku} · ${current.from} → ${current.to}` : (state?.data.note ?? "Choose a period. Nothing is changed by replaying it."))}
      </p>
      {state && (
        <p className="w-full text-muted-foreground">
          Stock = balances rebuilt from the ledger. Markers = recorded events. Movement drawn between two places = interpolation.
          {" "}At the docks then: {atDocks.length ? atDocks.map((d) => `${d.plate} at ${d.dock}`).join(", ") : "no recorded vehicle"}.
        </p>
      )}
    </div>
  );
}
