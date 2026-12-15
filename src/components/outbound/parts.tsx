/** Pieces shared by the order, replenishment, picking, packing and dispatch screens. */
import Link from "next/link";
import { ToneBadge } from "@/components/status-badge";
import { PageHeader } from "@/components/page-parts";
import { JOURNEY_STEPS, stageLabel } from "@/domain/outbound";
import { toneFor, type Tone } from "@/domain/labels";
import { MODULES } from "@/config/navigation";
import { cn } from "@/lib/utils";

export { MODULES };

export function ModuleHeader({ module, current, title, description, children }: { module: keyof typeof MODULES; current: string; title?: string; description?: string; children?: React.ReactNode }) {
  const m = MODULES[module];
  return (
    <>
      <PageHeader title={title ?? m.title} description={description}>
        {children}
      </PageHeader>
      <nav aria-label="Section" className="-mb-px flex gap-1 overflow-x-auto border-b lg:flex-wrap">
        {m.tabs.map(([href, label]) => (
          <Link
            key={href}
            href={href}
            aria-current={href === current ? "page" : undefined}
            className={cn("shrink-0 border-b-2 px-3 py-2 text-sm", href === current ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}

const STAGE_TONE: Record<string, Tone> = {
  DRAFT: "neutral", CONFIRMED: "info", PENDING_ALLOCATION: "warning", PARTIALLY_ALLOCATED: "warning", ALLOCATED: "info", RELEASED: "info",
  AWAITING_REPLENISHMENT: "special", PICKING: "info", PARTIALLY_PICKED: "info", VAS: "special", PACKING: "info", READY_FOR_STAGING: "info",
  STAGED: "info", LOADING: "info", DISPATCHED: "success", PARTIALLY_DELIVERED: "warning", DELIVERED: "success", CLOSED: "success", ON_HOLD: "danger", CANCELLED: "neutral",
};

export const StageBadge = ({ stage }: { stage: string }) => <ToneBadge tone={STAGE_TONE[stage] ?? toneFor(stage)}>{stageLabel(stage)}</ToneBadge>;
export const Badge = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => <ToneBadge tone={tone}>{String(children)}</ToneBadge>;

export function OrderJourney({ order }: { order: { confirmedAt: Date | null; allocatedAt: Date | null; releasedAt: Date | null; pickedAt: Date | null; packedAt: Date | null; stagedAt: Date | null; loadedAt: Date | null; dispatchedAt: Date | null; deliveredAt: Date | null; closedAt: Date | null; stage: string } }) {
  const times = [order.confirmedAt, order.allocatedAt, order.releasedAt, order.pickedAt, order.packedAt, order.stagedAt, order.loadedAt, order.dispatchedAt, order.deliveredAt, order.closedAt];
  const current = times.findIndex((t) => !t);
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" });
  return (
    <ol className="flex gap-1 overflow-x-auto pb-1" aria-label="Order journey">
      {JOURNEY_STEPS.map((step, i) => (
        <li
          key={step}
          aria-current={i === current ? "step" : undefined}
          className={cn(
            "min-w-24 flex-1 rounded-md border px-2 py-1.5 text-xs",
            times[i] ? "border-tone-success-fg bg-tone-success text-tone-success-fg" : i === current && order.stage !== "CANCELLED" ? "border-primary font-semibold ring-2 ring-primary/40" : "text-muted-foreground",
          )}
        >
          <span className="block font-medium">{times[i] ? "✓ " : ""}{step}</span>
          <span className="block tabular-nums">{times[i] ? fmt.format(times[i]) : i === current ? "Next" : "—"}</span>
        </li>
      ))}
    </ol>
  );
}

export const Hidden = ({ name, value }: { name: string; value: string | number }) => <input type="hidden" name={name} value={value} />;

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
