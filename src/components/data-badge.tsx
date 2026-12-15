import { Calculator, ClipboardCheck, FlaskConical, Ruler } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/** The four data classes every figure in the application belongs to. */
const CLASSES = {
  simulated: { label: "Simulated", icon: FlaskConical, className: "bg-tone-warning text-tone-warning-fg" },
  benchmark: { label: "Design benchmark", icon: Ruler, className: "bg-tone-special text-tone-special-fg" },
  calculated: { label: "Calculated", icon: Calculator, className: "bg-tone-info text-tone-info-fg" },
  recorded: { label: "Recorded", icon: ClipboardCheck, className: "bg-tone-success text-tone-success-fg" },
} as const;

export type DataClass = keyof typeof CLASSES;

export function DataBadge({ kind }: { kind: DataClass }) {
  const { label, icon: Icon, className } = CLASSES[kind];
  return (
    <Badge variant="secondary" className={className}>
      <Icon aria-hidden />
      {label}
    </Badge>
  );
}
