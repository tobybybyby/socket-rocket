/** Family illustration used where no verified product photograph exists. */
import { Cable, PlugZap, ToggleRight } from "lucide-react";
import { cn } from "@/lib/utils";

const ART = {
  Wire: { icon: Cable, tone: "bg-tone-warning text-tone-warning-fg" },
  "Wiring device": { icon: ToggleRight, tone: "bg-tone-info text-tone-info-fg" },
  Protection: { icon: PlugZap, tone: "bg-tone-success text-tone-success-fg" },
} as const;

export function ProductThumb({ family, large }: { family: string; large?: boolean }) {
  const { icon: Icon, tone } = ART[family as keyof typeof ART] ?? ART.Protection;
  return (
    <span
      role="img"
      aria-label={`${family} illustration, not a product photograph`}
      title="Illustration, not a product photograph"
      className={cn("flex shrink-0 items-center justify-center rounded-md", tone, large ? "size-40" : "size-8")}
    >
      <Icon className={large ? "size-20" : "size-4"} aria-hidden />
    </span>
  );
}
