import Link from "next/link";
import { DataBadge } from "@/components/data-badge";
import { DataGrid, type GridColumn } from "@/components/data-grid";
import { PageHeader, Section } from "@/components/page-parts";
import { ToneBadge } from "@/components/status-badge";
import { ROADMAP } from "@/config/roadmap";
import { formatDateTime } from "@/domain/format";
import { words } from "@/domain/labels";
import { PERMISSIONS, ROLE_PERMISSIONS, ROLES, type Permission, type RoleCode } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { cn } from "@/lib/utils";

const TABS = { audit: "Audit log", parameters: "Design parameters", roles: "Roles and permissions", schedule: "Shift schedule", roadmap: "Roadmap and demo data" };
type Tab = keyof typeof TABS;

const AUDIT: GridColumn[] = [
  { key: "time", label: "Time (ICT)" },
  { key: "user", label: "User", filter: true },
  { key: "action", label: "Action", type: "badge", filter: true },
  { key: "role", label: "Role", filter: true },
  { key: "entity", label: "Entity", filter: true },
  { key: "record", label: "Record", type: "link" },
  { key: "from", label: "Previous state" },
  { key: "to", label: "New state" },
  { key: "quantity", label: "Quantity", type: "number" },
  { key: "reason", label: "Reason" },
  { key: "tx", label: "Transaction", type: "link", hrefKey: "txHref" },
  { key: "detail", label: "Detail" },
];

/** The screen that shows an audited record. */
const RECORD_PAGE: Record<string, (id: string) => string> = {
  Sku: (id) => `/products/${id}`,
  Location: (id) => `/locations/${id}`,
  ASN: (id) => `/inbound/asn/${encodeURIComponent(id)}`,
  Vehicle: (id) => `/yard/visit/${id}`,
  Appointment: () => "/yard/calendar",
  Pallet: (id) => `/inbound/pallet/${encodeURIComponent(id)}`,
  Task: (id) => `/inbound/task/${id.replace(/\D/g, "").replace(/^0+/, "")}`,
  Hold: () => "/inbound/quarantine",
  Exception: () => "/inbound",
};
const PARAMETERS: GridColumn[] = [
  { key: "label", label: "Parameter" },
  { key: "value", label: "Value" },
  { key: "unit", label: "Unit" },
  { key: "evidence", label: "Evidence", type: "badge", filter: true },
  { key: "source", label: "Source" },
];

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const user = await requireUser();
  const raw = (await searchParams).tab;
  const tab: Tab = (Object.keys(TABS) as Tab[]).find((t) => t === raw) ?? "audit";
  const db = await getDb();

  let body: React.ReactNode;
  if (tab === "audit") {
    const entries = await db.auditLog.findMany({ include: { user: true }, orderBy: { id: "desc" }, take: 500 });
    body = (
      <Section title="Audit log" description="Who changed what, from which state to which, and why. Stock movements themselves are in the movement ledger.">
        <DataGrid
          name="audit-log"
          columns={AUDIT}
          empty="No changes have been recorded since the demo data was generated."
          rows={entries.map((e) => ({
            id: String(e.id),
            href: RECORD_PAGE[e.entityType]?.(e.entityId) ?? "/settings",
            time: formatDateTime(e.occurredAt),
            user: e.user.name,
            action: words(e.action),
            role: e.role ?? "",
            entity: e.entityType,
            record: e.entityId,
            from: e.fromState ?? "",
            to: e.toState ?? "",
            quantity: e.quantity,
            reason: e.reason ?? "",
            tx: e.transactionId ? `TX-${String(e.transactionId).padStart(6, "0")}` : "",
            txHref: e.transactionId ? `/transactions/${e.transactionId}` : null,
            detail: e.detail,
          }))}
        />
      </Section>
    );
  } else if (tab === "parameters") {
    const parameters = await db.designParameter.findMany({ orderBy: { key: "asc" } });
    body = (
      <Section title="Design parameters" description="Targets and design values from the source documents, not measurements." actions={<DataBadge kind="benchmark" />}>
        <DataGrid name="design-parameters" columns={PARAMETERS} rows={parameters.map((p) => ({ id: p.key, label: p.label, value: p.value, unit: p.unit, evidence: words(p.status), source: p.source }))} />
      </Section>
    );
  } else if (tab === "roles") {
    body = (
      <Section title="Roles and permissions" description="Enforced by the posting service. The matrix is an assumption to be confirmed.">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b align-bottom">
              <th className="py-1 text-left">Permission</th>
              {(Object.keys(ROLES) as RoleCode[]).map((r) => (
                <th key={r} className={cn("px-1 text-center font-medium", r === user.role && "bg-tone-info")}>
                  {ROLES[r]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(Object.keys(PERMISSIONS) as Permission[]).map((p) => (
              <tr key={p} className="border-b last:border-0">
                <th className="min-w-44 py-1 text-left font-normal">{PERMISSIONS[p]}</th>
                {(Object.keys(ROLES) as RoleCode[]).map((r) => (
                  <td key={r} className={cn("text-center", r === user.role && "bg-tone-info")}>
                    {ROLE_PERMISSIONS[r].includes(p) ? <span aria-label="Allowed">✓</span> : <span aria-label="Not allowed" className="text-muted-foreground">–</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    );
  } else if (tab === "schedule") {
    const blocks = await db.scheduleBlock.findMany({ orderBy: { startTime: "asc" } });
    body = (
      <Section title="Shift schedule" description="Accepted by the owner on 13 Dec 2026. Vietnam time.">
        <ul className="divide-y text-sm">
          {blocks.map((b) => (
            <li key={b.code} className="flex gap-4 py-1.5">
              <span className="w-28 tabular-nums">
                {b.startTime}–{b.endTime}
              </span>
              <span className="flex-1">{b.label}</span>
              <ToneBadge tone="neutral">{words(b.kind)}</ToneBadge>
            </li>
          ))}
        </ul>
      </Section>
    );
  } else {
    const meta = await db.systemMeta.findMany();
    const seeded = meta.find((m) => m.key === "seededAt");
    body = (
      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="Roadmap" description="One phase at a time">
          <ul className="space-y-2 text-sm">
            {ROADMAP.map((p) => (
              <li key={p.phase} className="flex justify-between gap-3">
                <span>
                  {p.phase}. {p.title}
                </span>
                <ToneBadge tone={p.status === "Complete" ? "success" : "neutral"}>{p.status}</ToneBadge>
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Demonstration data">
          <p className="text-sm">
            Generated {seeded ? formatDateTime(new Date(seeded.value)) : "never"}, version {meta.find((m) => m.key === "seedVersion")?.value}.
            History covers the previous 30 days.
          </p>
          <p className="mt-2 text-sm">To start again, stop the application and run:</p>
          <pre className="mt-1 rounded bg-muted p-2 text-xs">npm run db:reset</pre>
          <p className="mt-2 text-xs text-muted-foreground">In-application reset and simulation controls are planned (see the requirements tracker).</p>
        </Section>
      </div>
    );
  }

  return (
    <>
      <PageHeader title="Settings & Audit Logs" />
      <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto border-b">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link
            key={t}
            href={`/settings?tab=${t}`}
            aria-current={t === tab ? "page" : undefined}
            className={cn("whitespace-nowrap border-b-2 px-3 py-1.5 text-sm", t === tab ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground")}
          >
            {TABS[t]}
          </Link>
        ))}
      </nav>
      {body}
    </>
  );
}
