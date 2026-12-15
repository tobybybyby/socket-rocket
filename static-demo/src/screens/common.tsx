import { Info } from "lucide-react";
import type { ReactNode } from "react";

export const Loading = ({ what = "the synthetic dataset" }: { what?: string }) => (
  <div role="status" aria-label="Loading" className="space-y-3">
    <p className="text-sm text-muted-foreground">Loading {what}…</p>
    <div className="h-24 animate-pulse rounded-md bg-muted" />
    <div className="h-48 animate-pulse rounded-md bg-muted" />
  </div>
);

export const ErrorNote = ({ message }: { message: string }) => (
  <p role="alert" className="panel border-l-4 border-l-tone-danger-fg p-4 text-sm">{message}</p>
);

/** A feature that needs the full application's server and ledger, said plainly. */
export function Restricted({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <aside className="panel flex gap-3 border-l-4 border-l-tone-info-fg p-4 text-sm" aria-label="Not available in the Pages demo">
      <Info className="mt-0.5 size-4 shrink-0 text-tone-info-fg" aria-hidden />
      <div className="space-y-1">
        <p className="font-semibold">{title}</p>
        <p className="text-muted-foreground">{children ?? "This screen works on live ledger records, which the full application keeps in SQLite. The Pages demo has no server, so it shows the synthetic dataset read-only."}</p>
      </div>
    </aside>
  );
}
