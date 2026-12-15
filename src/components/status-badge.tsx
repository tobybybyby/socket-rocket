import { Badge } from "@/components/ui/badge";
import { STATUS_TONE, words, type Tone } from "@/domain/labels";

const TONE_CLASS: Record<Tone, string> = {
  info: "bg-tone-info text-tone-info-fg",
  success: "bg-tone-success text-tone-success-fg",
  warning: "bg-tone-warning text-tone-warning-fg",
  danger: "bg-tone-danger text-tone-danger-fg",
  special: "bg-tone-special text-tone-special-fg",
  neutral: "bg-secondary text-secondary-foreground",
};

export function ToneBadge({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <Badge variant="secondary" className={TONE_CLASS[tone]}>
      {children}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <ToneBadge tone={STATUS_TONE[status] ?? "neutral"}>{words(status)}</ToneBadge>;
}
