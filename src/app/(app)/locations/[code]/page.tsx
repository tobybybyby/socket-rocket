import { notFound } from "next/navigation";
import { AuditList } from "@/components/audit-list";
import { BlockForm } from "@/components/forms";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { StockTable } from "@/components/stock-table";
import { ToneBadge } from "@/components/status-badge";
import { TransactionTable } from "@/components/transaction-table";
import { toneFor, words } from "@/domain/labels";
import { occupancyOf, statusOf } from "@/domain/location-status";
import { can, ROLES } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { HISTORY_LIMIT, locationDetail } from "@/server/queries";
import { requireUser } from "@/server/session";

export default async function LocationPage({ params }: PageProps<"/locations/[code]">) {
  const user = await requireUser();
  const detail = await locationDetail(await getDb(), decodeURIComponent((await params).code).toUpperCase());
  if (!detail) notFound();
  const { location, balances, history, total, audit } = detail;

  const occupancy = occupancyOf(location, balances);
  const status = statusOf(location, balances);
  const amount = (n: number | null) => (n === null || !occupancy.capacity ? "Not defined" : `${n} ${occupancy.capacity.unit}`);

  const tasks = await (await getDb()).task.findMany({ where: { type: "PUTAWAY", status: { notIn: ["DONE", "CANCELLED"] }, OR: [{ fromCode: location.code }, { toCode: location.code }] } });
  return (
    <>
      <PageHeader title={location.code} description={`${words(location.type)} · ${location.zone?.name ?? "no zone"}`}>
        <ToneBadge tone={toneFor(status)}>{status}</ToneBadge>
      </PageHeader>
      <Section title="Location">
        <Facts
          items={[
            ["Rack row", location.rackRow ?? "–"],
            ["Bay", location.bay ?? "–"],
            ["Level", location.level ?? "–"],
            ["Position", location.position ?? "–"],
            ["Capacity", amount(occupancy.capacity?.amount ?? null)],
            ["Occupied", amount(occupancy.used)],
            ["Remaining", amount(occupancy.remaining)],
            ["Current load", balances.length ? `${occupancy.loadKg.toLocaleString("en-US", { maximumFractionDigits: 1 })} kg` : "0 kg"],
            ["Licence plates", balances.flatMap((b) => (b.lpn ? [b.lpn.code] : [])).join(", ") || "–"],
            ["Current tasks", tasks.length ? <span key="t" className="flex flex-wrap gap-2">{tasks.map((t) => <CodeLink key={t.id} href={`/inbound/task/${t.id}`}>{`PT-${String(t.id).padStart(4, "0")}`}</CodeLink>)}</span> : "None"],
            ["Maximum load", location.maxWeightKg ? `${location.maxWeightKg.toLocaleString("en-US")} kg` : "–"],
            ["Wire cage", location.caged ? "Yes" : "No"],
            [
              "Assigned SKU",
              location.assignedSku ? (
                <CodeLink key="s" href={`/products/${location.assignedSku.code}`}>{location.assignedSku.code}</CodeLink>
              ) : (
                "–"
              ),
            ],
            ["Block reason", location.blockReason ?? "–"],
          ]}
        />
      </Section>
      <Section title="Contents now">
        <StockTable rows={balances} />
      </Section>
      <Section
        title={location.blocked ? "Unblock" : "Block"}
        description="A blocked location accepts no stock. Stock already there can still be moved out."
      >
        {can(user.role, "location.block") ? (
          <BlockForm code={location.code} blocked={location.blocked} />
        ) : (
          <p className="text-sm">The {ROLES[user.role]} role cannot block or unblock locations.</p>
        )}
      </Section>
      <Section
        title="Movements in and out, newest first"
        description={total > HISTORY_LIMIT ? `Latest ${HISTORY_LIMIT} of ${total}.` : undefined}
      >
        <TransactionTable rows={history} />
      </Section>
      <AuditList entries={audit} />
    </>
  );
}
