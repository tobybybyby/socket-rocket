"use client";

/** Follow Product: where something is now, and each recorded stage of how it got there. */
import { ChevronLeft, ChevronRight, LocateFixed, Pause, Play, Repeat, X } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import type { FindResult, FollowStage } from "@/server/twin/records";

export interface Following {
  result: FindResult;
  step: number | null;
  auto: boolean;
}

const words = (t: string) => t.toLowerCase().replaceAll("_", " ");
const duration = (min: number) => (min < 90 ? `${min} min` : min < 2880 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 1440)} days ${Math.floor((min % 1440) / 60)} h`);

export function FollowPanel({ following, onChange, onClose, onLocate, onStage, onReplay, onFollow }: {
  following: Following;
  onChange: (f: Following) => void;
  onClose: () => void;
  onLocate: (codes: string[]) => void;
  onStage: (s: FollowStage) => void;
  onReplay: (stages: FollowStage[]) => void;
  onFollow: (q: string) => void;
}) {
  const { result, step, auto } = following;
  const stages = result.stages;
  const stage = step === null ? null : stages[step];
  const go = (i: number, keepAuto = false) => {
    if (!stages[i]) return;
    onChange({ result, step: i, auto: keepAuto && i < stages.length - 1 });
    onStage(stages[i]);
  };

  useEffect(() => {
    if (!auto || step === null) return;
    const timer = setTimeout(() => go(step + 1, true), 3500);
    return () => clearTimeout(timer);
  });

  return (
    <aside aria-label="Follow product" className="flex h-full w-full flex-col overflow-hidden bg-card">
      <header className="flex items-center justify-between border-b px-3 py-2">
        <h2 className="text-sm font-semibold">{result.kind} found</h2>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close follow product"><X aria-hidden /></Button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <h3 className="font-mono text-base font-semibold break-words">{result.label}</h3>
        {result.progress.current && (
          <dl className="grid grid-cols-[7rem_1fr] gap-x-2 rounded-md border p-2 text-xs">
            <dt className="text-muted-foreground">Previous stage</dt><dd>{result.progress.previous ?? "None recorded"}</dd>
            <dt className="text-muted-foreground">Latest stage</dt><dd className="font-semibold">{result.progress.current}</dd>
            <dt className="text-muted-foreground">Next expected</dt><dd>{result.progress.next ?? "Nothing further is expected"}</dd>
            <dt className="text-muted-foreground">Quantity</dt><dd>{result.progress.quantity}</dd>
            <dt className="text-muted-foreground">Employee</dt><dd>{result.progress.employee ?? "Not shown for your role"}</dd>
            <dt className="text-muted-foreground">Equipment</dt><dd>{result.progress.equipment ?? "None assigned"}</dd>
            <dt className="text-muted-foreground">Stage duration</dt><dd>{result.progress.stageMin === null ? "Not known" : `${duration(result.progress.stageMin)} after the previous one`}</dd>
            <dt className="text-muted-foreground">Waiting</dt><dd>{duration(result.progress.waitingMin ?? 0)} since the last record</dd>
            <dt className="text-muted-foreground">Transaction</dt><dd className="font-mono">{result.progress.reference ?? "No reference"}</dd>
          </dl>
        )}
        {result.related.length > 0 && (
          <ul className="space-y-0.5 text-xs" aria-label="Related orders and returns">
            {result.related.map((r) => <li key={r.href + r.label}><Link className="underline" href={r.href}>{r.label}</Link></li>)}
          </ul>
        )}
        <p className="text-sm">{result.locations.length ? `Held now in ${result.locations.length} ${result.locations.length === 1 ? "place" : "places"}.` : "Not in stock now."} {result.total ? `${result.total} recorded stages.` : ""}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!result.locations.length} onClick={() => onLocate(result.locations)}><LocateFixed aria-hidden /> Locate now</Button>
          <Button size="sm" variant="outline" disabled={!stages.length} onClick={() => go(0)}>Follow product</Button>
          <Button size="sm" variant="outline" disabled={!stages.length} onClick={() => onReplay(stages)}><Repeat aria-hidden /> Replay movement</Button>
          <Button size="sm" variant="outline" asChild><Link href={result.journeyHref}>View product journey</Link></Button>
        </div>

        {stage && (
          <div className="rounded-md border border-teal p-2 text-sm" aria-live="polite">
            <p className="font-semibold">Stage {step! + 1} of {stages.length}: {words(stage.type)}</p>
            <dl className="grid grid-cols-[7rem_1fr] gap-x-2 text-xs">
              <dt className="text-muted-foreground">Time</dt><dd>{new Date(stage.at).toLocaleString("en-GB")}</dd>
              <dt className="text-muted-foreground">From</dt><dd className="font-mono">{stage.from}</dd>
              <dt className="text-muted-foreground">To</dt><dd className="font-mono">{stage.to}</dd>
              <dt className="text-muted-foreground">Quantity</dt><dd>{stage.quantity.toLocaleString("en-GB")} {stage.uom}{stage.lpn ? ` on ${stage.lpn}` : ""}</dd>
              <dt className="text-muted-foreground">Employee</dt><dd>{stage.by ?? "Not shown for your role"}</dd>
              <dt className="text-muted-foreground">Waited before</dt><dd>{stage.sincePreviousMin === null ? "First record" : duration(stage.sincePreviousMin)}</dd>
              <dt className="text-muted-foreground">Condition</dt><dd>{stage.status ? words(stage.status) : "Unchanged"}</dd>
              <dt className="text-muted-foreground">Reference</dt><dd className="font-mono">{stage.reference ?? "None"}</dd>
            </dl>
            <div className="mt-2 flex gap-1">
              <Button size="icon-sm" variant="outline" aria-label="Previous stage" disabled={step === 0} onClick={() => go(step! - 1)}><ChevronLeft aria-hidden /></Button>
              <Button size="icon-sm" variant="outline" aria-label={auto ? "Pause" : "Play stages"} onClick={() => onChange({ result, step, auto: !auto })}>{auto ? <Pause aria-hidden /> : <Play aria-hidden />}</Button>
              <Button size="icon-sm" variant="outline" aria-label="Next stage" disabled={step === stages.length - 1} onClick={() => go(step! + 1)}><ChevronRight aria-hidden /></Button>
            </div>
          </div>
        )}

        {result.branches.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-muted-foreground">Related licence plates (splits, kits and the same lot)</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {result.branches.map((b) => <button key={b} type="button" className="rounded border px-1.5 py-0.5 font-mono text-xs hover:bg-muted" onClick={() => onFollow(b)}>{b}</button>)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Only part of a pallet continues into a carton or kit. Quantities on each stage show how much moved.</p>
          </div>
        )}

        {stages.length > 0 && (
          <ol className="space-y-1 border-l pl-3 text-xs">
            {stages.map((s, i) => (
              <li key={i}>
                <button type="button" className={`text-left hover:underline ${i === step ? "font-semibold" : ""}`} onClick={() => go(i)}>
                  {new Date(s.at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} · {words(s.type)} · <span className="font-mono">{s.to}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </aside>
  );
}
