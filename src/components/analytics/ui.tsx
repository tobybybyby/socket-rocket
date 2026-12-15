/** Server-rendered pieces of the analytics screens. */
import { ArrowDownRight, ArrowRight, ArrowUpRight, Info } from "lucide-react";
import Link from "next/link";
import { ModuleHeader } from "@/components/outbound/parts";
import { Sparkline } from "@/components/page-parts";
import { DEPARTMENTS, PROVENANCE, SOURCES, type Provenance, type Source } from "@/domain/analytics/core";
import { definition } from "@/domain/analytics/dictionary";
import { change, type Value } from "@/domain/analytics/metrics";
import { ANALYTICS_RANGES, type Window } from "@/domain/analytics/period";
import { isoDay } from "@/domain/period";
import { cn } from "@/lib/utils";
import type { MODULES } from "@/config/navigation";

export const fmt = (v: number | null | undefined, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "–" : v.toLocaleString("en-US", { maximumFractionDigits: digits }));
export const vnd = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${Math.round(v).toLocaleString("en-US")} ₫`);
export const withUnit = (v: number | null, unit: string, digits = 1) => (v === null ? "–" : `${fmt(v, digits)}${unit === "%" ? "%" : ` ${unit}`}`);

/** Says which dataset a screen shows and what kinds of figure are on it. */
export function DataNote({ source, kinds, extra }: { source: Source; kinds: Provenance[]; extra?: string }) {
  return (
    <aside aria-label="Data provenance" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-1.5 text-xs", source === "history" ? "border-tone-warning-fg bg-tone-warning text-tone-warning-fg" : "bg-tone-info text-tone-info-fg")}>
      <b>{SOURCES[source].label}</b>
      <span>{SOURCES[source].note}</span>
      <span className="ml-auto flex flex-wrap gap-1">
        {kinds.map((k) => <span key={k} className="rounded border border-current px-1.5">{PROVENANCE[k]}</span>)}
      </span>
      {extra && <span className="w-full">{extra}</span>}
    </aside>
  );
}

export function Filters({ source, window, department, children, departments = true, range = true }: { source: Source; window: Window; department?: string; children?: React.ReactNode; departments?: boolean; range?: boolean }) {
  return (
    <form className="panel flex flex-wrap items-end gap-3 p-3 print:hidden">
      <label className="grid gap-1 text-xs text-muted-foreground">Data source
        <select name="data" defaultValue={source} className="field text-foreground">
          {Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </label>
      {range && (
        <>
          <label className="grid gap-1 text-xs text-muted-foreground">Period
            <select name="range" defaultValue={window.key} className="field text-foreground">
              {Object.entries(ANALYTICS_RANGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">Custom from<input type="date" name="from" defaultValue={isoDay(window.start)} className="field text-foreground" /></label>
          <label className="grid gap-1 text-xs text-muted-foreground">to<input type="date" name="to" defaultValue={isoDay(Math.max(window.start, window.end - 1))} className="field text-foreground" /></label>
        </>
      )}
      {departments && (
        <label className="grid gap-1 text-xs text-muted-foreground">Department
          <select name="dept" defaultValue={department ?? ""} className="field text-foreground">
            <option value="">All</option>
            {Object.keys(DEPARTMENTS).map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
      )}
      {children}
      <button type="submit" className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">Apply</button>
      {range && <p className="w-full text-xs text-muted-foreground">{isoDay(window.start)} to {isoDay(Math.max(window.start, window.end - 1))}{window.partial ? " (still running: compared with the same elapsed part of the period before)" : " compared with the period before"}. Choose “Custom” to use the two dates.</p>}
    </form>
  );
}

export const InfoLink = ({ kpi }: { kpi: string }) => (
  <Link href={`/decisions/kpi#${kpi}`} title={definition(kpi)?.formula} aria-label={`Definition of ${definition(kpi)?.name ?? kpi}`} className="text-muted-foreground hover:text-primary print:hidden">
    <Info className="size-3.5" />
  </Link>
);

/** One headline figure with its comparison, target, sample and way into the records. */
export function Kpi({ kpi, label, current, previous, trend, href, source }: { kpi: string; label?: string; current: Value; previous?: Value; trend?: (number | null)[]; href: string; source: Source }) {
  const def = definition(kpi)!;
  const delta = previous ? change(current, previous) : null;
  const good = !delta || Math.abs(delta.amount) < 0.05 || (def.direction !== "Higher is better" && def.direction !== "Lower is better") ? null : delta.amount > 0 === (def.direction === "Higher is better");
  const Arrow = !delta || Math.abs(delta.amount) < 0.05 ? ArrowRight : delta.amount > 0 ? ArrowUpRight : ArrowDownRight;
  const warning = def.direction === "Capacity warning" && def.target !== undefined && current.value !== null && current.value > def.target;
  const variance = def.target !== undefined && current.value !== null ? current.value - def.target : null;
  return (
    <div className={cn("panel grid min-w-0 content-start gap-1 border-l-4 px-3 py-2", warning ? "border-l-tone-warning-fg" : "border-l-primary")}>
      <span className="flex items-center justify-between gap-1 text-xs font-medium text-muted-foreground"><span className="truncate">{label ?? def.name}</span><InfoLink kpi={kpi} /></span>
      <span className="text-3xl font-semibold leading-none tabular-nums">{current.value === null ? <span className="text-base text-muted-foreground">Insufficient data</span> : withUnit(current.value, current.unit)}</span>
      {trend && <Sparkline points={trend.filter((v): v is number => v !== null)} label={`${def.name} trend`} />}
      <span className={cn("flex items-center gap-1 text-xs", good === true && "text-tone-success-fg", good === false && "text-tone-danger-fg", good === null && "text-muted-foreground")}>
        <Arrow className="size-3" aria-hidden />
        {delta ? `${delta.amount >= 0 ? "+" : ""}${fmt(delta.amount)} ${delta.unit} vs ${withUnit(previous!.value, previous!.unit)}${good === null ? "" : good ? " (better)" : " (worse)"}` : "No comparable earlier figure"}
      </span>
      <span className="text-xs text-muted-foreground">
        {def.target !== undefined ? `${def.direction === "Capacity warning" ? "Warning above" : "Target"} ${def.target}${def.unit === "%" ? "%" : ""}${variance === null ? "" : ` · ${variance >= 0 ? "+" : ""}${fmt(variance)} pts`}${warning ? " · ▲ over" : ""}` : "No documented target"}
      </span>
      <span className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span>n = {current.sample.toLocaleString("en-US")} · {source === "history" ? "synthetic" : "recorded"}</span>
        <Link href={href} className="shrink-0 font-medium text-primary hover:underline print:hidden">Drill down →</Link>
      </span>
    </div>
  );
}

export const KpiGrid = ({ children }: { children: React.ReactNode }) => <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">{children}</div>;
export const Pair = ({ children }: { children: React.ReactNode }) => <div className="grid gap-4 xl:grid-cols-2">{children}</div>;

/** Shade is a second cue only: every cell shows its number. */
export function Heatmap({ columns, rows, unit, links }: { columns: string[]; rows: { label: string; cells: (number | null)[] }[]; unit: string; links?: string[] }) {
  const max = Math.max(0, ...rows.flatMap((r) => r.cells.map((c) => c ?? 0)));
  if (!max) return <p className="py-6 text-center text-sm text-muted-foreground">Nothing recorded in this period.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0.5 text-xs">
        <caption className="sr-only">{unit}</caption>
        <thead><tr><th />{columns.map((c) => <th key={c} className="font-medium text-muted-foreground">{c}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.label}>
              <th className="whitespace-nowrap pr-2 text-left font-medium">{links ? <Link href={links[i]} className="text-primary hover:underline">{r.label}</Link> : r.label}</th>
              {r.cells.map((v, j) => (
                <td key={j} className="rounded px-1 py-1 text-center tabular-nums" style={{ background: v ? `color-mix(in srgb, #2563eb ${Math.round(8 + (v / max) * 40)}%, transparent)` : "var(--muted)" }}>{v ? fmt(v, 0) : "·"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted-foreground">{unit}. Darker means more.</p>
    </div>
  );
}

export function Screen({ module, current, title, description, children }: { module: keyof typeof MODULES; current: string; title: string; description: string; children: React.ReactNode }) {
  return (
    <>
      <ModuleHeader module={module} current={current} title={title} description={description} />
      {children}
    </>
  );
}

export const Denied = ({ module, current }: { module: keyof typeof MODULES; current: string }) => (
  <Screen module={module} current={current} title="Not available for your role" description="This screen holds information your role may not see. Ask a supervisor or the warehouse manager.">
    <p className="panel p-4 text-sm">Your own tasks are on the screens of your work area.</p>
  </Screen>
);
