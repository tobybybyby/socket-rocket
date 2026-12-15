"use client";

/** Spatial Validation Mode: what the checks found and where each position comes from. */
import { accessUnverified, UNVERIFIED_ACCESS_FACES } from "@/domain/access";
import { anchorOf, CONFIDENCE } from "@/domain/spatial";
import type { MappingStatus } from "@/domain/validation";
import type { Selection, ValidationView } from "./types";

export const STATUS: Record<MappingStatus, { label: string; colour: string }> = {
  ...CONFIDENCE,
  invalid: { label: "Invalid", colour: "#dc2626" },
  unmapped: { label: "Unmapped", colour: "#0f172a" },
};

const RESULT = { pass: ["Pass", "bg-tone-success text-tone-success-fg"], warn: ["Warning", "bg-tone-warning text-tone-warning-fg"], fail: ["Fail", "bg-tone-danger text-tone-danger-fg"] } as const;

const OVERLAYS = [["anchors", "Anchor points"], ["volumes", "Interaction volumes"], ["zones", "Zone boundaries"], ["paths", "Movement paths"], ["ids", "Identifiers"]] as const;

/** The location code at the start of a finding, if it has one. */
const codeOf = (item: string) => item.split(/[:/ ]/)[0];

export function ValidationPanel({ view, selection, onToggle, onSelect, onClose }: {
  view: ValidationView;
  selection: Selection;
  onToggle: (k: (typeof OVERLAYS)[number][0]) => void;
  onSelect: (s: Selection) => void;
  onClose: () => void;
}) {
  const { report } = view;
  const code = selection?.kind === "location" ? selection.id : null;
  const anchor = code ? anchorOf(code) : null;
  const slot = code ? /^(R\d\d)-S(\d\d)-L(\d\d)-P(\d\d)$/.exec(code) : null;
  const status = code ? (report.status[code] ?? "unmapped") : null;
  const select = (item: string) => onSelect({ kind: "location", id: codeOf(item) });
  return (
    <div className="space-y-3 p-2 text-xs" data-testid="validation-panel">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Spatial validation</h2>
        <button type="button" className="rounded border px-1.5 hover:bg-muted" onClick={onClose}>Close</button>
      </div>
      <ul aria-label="Mapping status">
        {(Object.keys(STATUS) as MappingStatus[]).map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-sm" style={{ background: STATUS[k].colour }} />
            {STATUS[k].label}
            <span className="ml-auto tabular-nums">{report.counts[k]}</span>
          </li>
        ))}
        <li className="flex border-t pt-0.5 font-medium">All locations<span className="ml-auto tabular-nums">{report.total}</span></li>
      </ul>
      {code && status && (
        <dl className="rounded-md border p-1.5" aria-label="Selected position">
          <dt className="font-semibold">{code}</dt>
          {slot && <dd>Face {slot[1]} · section {Number(slot[2])} · level {Number(slot[3])} · position {Number(slot[4])}</dd>}
          {anchor ? (
            <>
              <dd>Zone {anchor.zone} · anchor x {anchor.x.toFixed(2)}, y {anchor.y.toFixed(2)}, height {anchor.h.toFixed(2)} m</dd>
              <dd>Volume {anchor.w.toFixed(2)} × {anchor.d.toFixed(2)} × {anchor.t.toFixed(2)} m</dd>
              <dd>{STATUS[status].label}: {anchor.source}</dd>
            </>
          ) : <dd>No physical anchor: unresolved.</dd>}
          {slot && <dd>Equipment access: {accessUnverified(code) ? "not verified" : "not surveyed; the model route is clear"}</dd>}
          {(report.issues[code] ?? []).map((i) => <dd key={i} className="text-tone-danger-fg">{i}</dd>)}
        </dl>
      )}
      <dl className="space-y-1 rounded-md border p-1.5" aria-label="What is and is not verified">
        <div><dt className="font-semibold">Inventory location mapping</dt><dd>{report.total - report.counts.invalid - report.counts.unmapped} of {report.total} locations mapped (statuses above). Says where stock is recorded, not how to reach it.</dd></div>
        <div><dt className="font-semibold">Verified equipment accessibility</dt><dd>None: no route has been surveyed on site.</dd></div>
        <div><dt className="font-semibold">Estimated movement paths</dt><dd>All drawn routes. A clear route in the model is still an estimate.</dd></div>
        <div><dt className="font-semibold">Unresolved physical access</dt><dd>{UNVERIFIED_ACCESS_FACES.join(", ")}: cage gates unknown. No distance, speed, productivity or route figures.</dd></div>
      </dl>
      <fieldset>
        <legend className="mb-1 font-semibold text-muted-foreground">Draw</legend>
        {OVERLAYS.map(([k, label]) => (
          <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={view[k]} onChange={() => onToggle(k)} /> {label}</label>
        ))}
      </fieldset>
      <ul className="space-y-1.5" aria-label="Checks">
        {report.checks.map((c) => (
          <li key={c.id}>
            <p><span className={`mr-1 rounded px-1 ${RESULT[c.result][1]}`}>{RESULT[c.result][0]}</span>{c.label}</p>
            <p className="text-muted-foreground">{c.detail}</p>
            {c.items.length > 0 && (
              <details>
                <summary className="cursor-pointer">Show items</summary>
                <ul>{c.items.map((i) => <li key={i}><button type="button" className="text-left underline" onClick={() => select(i)}>{i}</button></li>)}</ul>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
