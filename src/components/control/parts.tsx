/** Pieces shared by the returns, inventory control, exception and equipment screens. */
import { Badge } from "@/components/outbound/parts";
import type { Tone } from "@/domain/labels";
import { cn } from "@/lib/utils";

export const num = (n: number, digits = 0) => n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
export const dong = (n: number) => `${num(n)} ₫`;
export const hours = (h: number | null) => (h === null ? "–" : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${num(h, 1)} h` : `${num(h / 24, 1)} d`);

const TONES: Record<string, Tone> = {
  // returns and holds
  "Pending approval": "warning", Approved: "info", Closed: "success", Rejected: "danger", Cancelled: "neutral", "Under inspection": "info",
  "Awaiting inspection": "warning", "Awaiting resolution": "special", "Disposition assigned": "special",
  // equipment
  Available: "success", Assigned: "info", Operating: "info", Idle: "neutral", Charging: "warning", Paused: "warning", Fault: "danger", Maintenance: "special", Offline: "neutral",
  // counts, adjustments, exceptions
  Posted: "success", Reversed: "neutral", "Pending recount": "warning", Completed: "success", "Variance to investigate": "warning", "Recount requested": "special",
  Open: "danger", Investigating: "info", "Awaiting action": "warning", "Awaiting external response": "warning", Resolved: "success", Verified: "success", Reopened: "danger",
  critical: "danger", high: "warning", warning: "neutral",
};

export const Tag = ({ children, tone }: { children: string; tone?: Tone }) => <Badge tone={tone ?? TONES[children] ?? "neutral"}>{children}</Badge>;

/** A bar with its figure written out, so that the reading does not depend on colour. */
export function Meter({ label, value, max, text, tone = "info", mark }: { label: string; value: number; max: number; text: string; tone?: "info" | "warning" | "danger" | "success" | "special" | "neutral"; mark?: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const fill = { info: "bg-primary", warning: "bg-tone-warning-fg", danger: "bg-tone-danger-fg", success: "bg-tone-success-fg", special: "bg-tone-special-fg", neutral: "bg-muted-foreground" }[tone];
  return (
    <div className="grid gap-1 text-sm">
      <div className="flex justify-between gap-3">
        <span className="min-w-0 truncate">{label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{text}</span>
      </div>
      <div className="relative h-2.5 rounded bg-muted">
        <div className={cn("h-2.5 rounded", fill)} style={{ width: `${pct}%` }} />
        {mark !== undefined && <span className="absolute -top-0.5 h-3.5 w-0.5 bg-foreground/60" style={{ left: `${Math.min(100, (mark / max) * 100)}%` }} />}
      </div>
    </div>
  );
}

export const select = "field";
export function Options({ rows, placeholder }: { rows: [string | number, string][]; placeholder?: string }) {
  return (
    <>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {rows.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </>
  );
}

export function Photos({ files }: { files: { id: number; name: string; label?: string | null }[] }) {
  if (!files.length) return <p className="text-sm text-muted-foreground">No photographs attached.</p>;
  return (
    <div className="flex flex-wrap gap-3">
      {files.map((f) => (
        <a key={f.id} href={`/api/attachments/${f.id}`} target="_blank" rel="noreferrer" className="block text-xs">
          {/* eslint-disable-next-line @next/next/no-img-element -- stored evidence served by our own route */}
          <img src={`/api/attachments/${f.id}`} alt={f.label ?? f.name} className="h-28 rounded-md border" />
          {f.label ?? f.name}
        </a>
      ))}
    </div>
  );
}
