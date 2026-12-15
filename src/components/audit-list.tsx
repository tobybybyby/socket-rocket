import { Section } from "@/components/page-parts";
import { formatDateTime } from "@/domain/format";
import type { auditTrail } from "@/server/queries";

const ACTION_LABEL: Record<string, string> = {
  SKU_UPDATE: "Product changed",
  SKU_CREATE: "Product created",
  LOCATION_BLOCK: "Location blocked",
  LOCATION_UNBLOCK: "Location unblocked",
};

export function AuditList({ entries }: { entries: Awaited<ReturnType<typeof auditTrail>> }) {
  if (entries.length === 0) return null;
  return (
    <Section title="Change history">
      <ul className="space-y-2 text-sm">
        {entries.map((e) => (
          <li key={e.id}>
            <span className="text-muted-foreground">{formatDateTime(e.occurredAt)}</span> · {e.user.name} · {ACTION_LABEL[e.action] ?? e.action}
            {e.detail && `: ${e.detail}`}
          </li>
        ))}
      </ul>
    </Section>
  );
}
