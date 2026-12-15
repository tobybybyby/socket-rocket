/** Layout pieces shared by every screen. */
import { AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, CircleAlert, Info } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function PageHeader({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** A titled panel; the container for tables and charts. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("panel flex min-w-0 flex-col", className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </header>
      <div className="min-w-0 flex-1 overflow-x-auto p-4">{children}</div>
    </section>
  );
}

export function Facts({ items, columns = 3 }: { items: [string, React.ReactNode][]; columns?: 2 | 3 }) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-3 sm:grid-cols-2", columns === 3 && "lg:grid-cols-3")}>
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-sm font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CodeLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="font-medium whitespace-nowrap text-primary hover:underline">
      {children}
    </Link>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

/** For functions that are not in use yet. Says what is missing and never shows a number. */
export function Unavailable({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-28 flex-col items-center justify-center gap-1 rounded-md border border-dashed bg-muted/60 p-4 text-center">
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-sm text-xs text-muted-foreground">{children}</p>
    </div>
  );
}

export function ProgressBar({ value, max, label, limit }: { value: number; max: number; label: string; limit?: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="relative h-2 w-full rounded bg-muted"
    >
      <div className={cn("h-2 rounded", limit && pct > limit ? "bg-destructive" : "bg-primary")} style={{ width: `${pct}%` }} />
      {limit && <span className="absolute -top-0.5 h-3 w-0.5 bg-foreground/60" style={{ left: `${limit}%` }} title={`Limit ${limit}%`} />}
    </div>
  );
}

export function Sparkline({ points, label }: { points: number[]; label: string }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const span = Math.max(...points) - min || 1;
  const d = points.map((p, i) => `${(i / (points.length - 1)) * 100},${22 - ((p - min) / span) * 20}`).join(" ");
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-6 w-full" role="img" aria-label={label}>
      <polyline points={d} fill="none" stroke="var(--primary)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export interface KpiProps {
  label: string;
  definition: string;
  href: string;
  /** null means the data for this figure does not exist yet. */
  value: string | null;
  unit?: string;
  target?: string;
  change?: { text: string; direction: "up" | "down" | "flat"; good: boolean | null };
  note?: string;
  trend?: number[];
  tone?: "warning" | "danger";
}

export function KpiCard({ label, definition, href, value, unit, target, change, note, trend, tone }: KpiProps) {
  const Arrow = change?.direction === "up" ? ArrowUpRight : change?.direction === "down" ? ArrowDownRight : ArrowRight;
  return (
    <Link
      href={href}
      title={definition}
      className={cn(
        "panel grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 border-l-4 px-3 py-2 hover:bg-muted/50",
        tone === "danger" ? "border-l-tone-danger-fg bg-tone-danger/50" : tone === "warning" ? "border-l-tone-warning-fg" : "border-l-primary",
      )}
    >
      <span className="col-span-2 flex items-center justify-between gap-1 text-xs font-medium text-muted-foreground">
        <span className="truncate">{label}</span>
        <Info className="size-3 shrink-0" aria-label={definition} />
      </span>
      <span className="flex items-baseline gap-1">
        <span className={cn("text-4xl font-semibold leading-none tabular-nums", value === null && "text-muted-foreground", tone === "danger" && "text-tone-danger-fg")}>{value ?? "—"}</span>
        {value !== null && unit && <span className="text-sm text-muted-foreground">{unit}</span>}
      </span>
      <span className="w-24 justify-self-end">{trend && <Sparkline points={trend} label={`${label} trend`} />}</span>
      {change ? (
        <span
          className={cn(
            "col-span-2 flex items-center gap-1 text-xs",
            change.good === true && "text-tone-success-fg",
            change.good === false && "text-tone-danger-fg",
            change.good === null && "text-muted-foreground",
          )}
        >
          <Arrow className="size-3" aria-hidden />
          {change.text}
        </span>
      ) : (
        <span className="col-span-2 text-xs text-muted-foreground">{note}</span>
      )}
      <span className="col-span-2 flex justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{target}</span>
        <span className="shrink-0 font-medium text-primary">View records →</span>
      </span>
    </Link>
  );
}

export interface Alert {
  id: string;
  severity: "critical" | "high" | "warning";
  title: string;
  entity: string;
  href: string;
  department: string;
  since: string | null;
  action: string;
}

export function AlertList({ alerts }: { alerts: Alert[] }) {
  if (alerts.length === 0) return <Empty>No open exceptions.</Empty>;
  return (
    <ul className="divide-y">
      {alerts.map((a) => {
        const Icon = a.severity === "critical" ? CircleAlert : AlertTriangle;
        const tone = a.severity === "critical" ? "text-tone-danger-fg" : "text-tone-warning-fg";
        return (
          <li key={a.id} className="flex gap-2 py-2.5 first:pt-0 last:pb-0">
            <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} aria-hidden />
            <div className="min-w-0 text-sm">
              <p className="font-medium">
                <span className={cn("mr-1 text-xs font-semibold capitalize", tone)}>{a.severity}</span>
                {a.title}
              </p>
              <p className="text-xs text-muted-foreground">
                <Link href={a.href} className="font-medium text-primary hover:underline">
                  {a.entity}
                </Link>{" "}
                · {a.department}
                {a.since && ` · ${a.since}`}
              </p>
              <p className="text-xs">Next: {a.action}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
