import { Empty } from "@/components/page-parts";
import { ToneBadge } from "@/components/status-badge";
import type { Tone } from "@/domain/labels";

export interface TimelineEvent {
  id: string;
  time: string;
  title: string;
  tone: Tone;
  /** Label and content pairs; empty values are dropped by the caller. */
  details: [string, React.ReactNode][];
}

export function Timeline({ events }: { events: TimelineEvent[] }) {
  if (events.length === 0) return <Empty>No recorded events.</Empty>;
  return (
    <ol className="relative ml-2 border-l">
      {events.map((e) => (
        <li key={e.id} className="relative pb-4 pl-5 last:pb-0">
          <span className="absolute -left-[5px] top-1.5 size-2.5 rounded-full bg-primary" aria-hidden />
          <div className="flex flex-wrap items-center gap-2">
            <ToneBadge tone={e.tone}>{e.title}</ToneBadge>
            <time className="text-xs text-muted-foreground">{e.time}</time>
          </div>
          <dl className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-xs">
            {e.details.map(([label, content]) => (
              <div key={label} className="flex gap-1">
                <dt className="text-muted-foreground">{label}:</dt>
                <dd className="font-medium">{content}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ol>
  );
}
