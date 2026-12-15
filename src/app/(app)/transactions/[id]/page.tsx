import { LEGACY_RECEIPT } from "@/domain/movements";
import { notFound } from "next/navigation";
import { DataBadge } from "@/components/data-badge";
import { ReverseForm } from "@/components/forms";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { StatusBadge, ToneBadge } from "@/components/status-badge";
import { Place } from "@/components/transaction-table";
import { formatDateTime, formatNumber, formatTxId } from "@/domain/format";
import { words } from "@/domain/labels";
import { can, ROLES } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { previewReversal } from "@/server/ledger";
import { transaction } from "@/server/queries";
import { requireUser } from "@/server/session";

export default async function TransactionPage({ params }: PageProps<"/transactions/[id]">) {
  const user = await requireUser();
  const id = Number((await params).id);
  const db = await getDb();
  const t = Number.isInteger(id) && id > 0 ? await transaction(db, id) : null;
  if (!t) notFound();

  const allowed = can(user.role, "inventory.reverse");
  const preview = allowed ? await previewReversal(db, { transactionId: t.id, operatorId: user.id }) : null;
  const lpnLink = (lpn: { code: string } | null) => (lpn ? <CodeLink href={`/lpns/${lpn.code}`}>{lpn.code}</CodeLink> : "None");

  return (
    <>
      <PageHeader title={formatTxId(t.id)} description={`${words(t.type)} posted ${formatDateTime(t.occurredAt)} (Vietnam time).`}>
        <ToneBadge tone={t.type === "REVERSAL" ? "danger" : "neutral"}>{words(t.type)}</ToneBadge>
        <DataBadge kind={t.origin === "RECORDED" ? "recorded" : "simulated"} />
      </PageHeader>

      <Section title="Transaction">
        <Facts
          items={[
            ["Operator", `${t.operator.name} (${t.operator.code})`],
            ["SKU", <CodeLink key="s" href={`/products/${t.sku.code}`}>{t.sku.code}</CodeLink>],
            ["Lot", <CodeLink key="l" href={`/lots/${t.lotId}`}>{t.lot.lotNo}</CodeLink>],
            ["Quantity", `${formatNumber(t.quantity)} ${t.uom}`],
            ["Source LPN", lpnLink(t.lpn)],
            ["Destination LPN", lpnLink(t.toLpn)],
            ["Source location", <Place key="f" location={t.fromLocation} />],
            ["Destination location", <Place key="t" location={t.toLocation} />],
            ["Status before", t.fromStatus ? <StatusBadge key="a" status={t.fromStatus} /> : "Outside the warehouse"],
            ["Status after", t.toStatus ? <StatusBadge key="b" status={t.toStatus} /> : "Outside the warehouse"],
            ["Reason", t.reason ?? "–"],
            ["Source document", t.referenceType === LEGACY_RECEIPT ? `Legacy demo receipt ${t.referenceId} (generated history; no ASN or pallet record)` : t.referenceId ? `${words(t.referenceType ?? "")} ${t.referenceId}` : "–"],
            [
              "Reverses",
              t.reversesId ? <CodeLink key="r" href={`/transactions/${t.reversesId}`}>{formatTxId(t.reversesId)}</CodeLink> : "–",
            ],
            [
              "Reversed by",
              t.reversedBy ? (
                <CodeLink key="rb" href={`/transactions/${t.reversedBy.id}`}>{formatTxId(t.reversedBy.id)}</CodeLink>
              ) : (
                "–"
              ),
            ],
          ]}
        />
      </Section>

      <Section title="Correction" description="The original stays in the ledger. A reversal posts the opposite movement.">
        {t.reversedBy && (
          <p role="status" className="text-sm text-tone-success-fg">
            Reversed by <CodeLink href={`/transactions/${t.reversedBy.id}`}>{formatTxId(t.reversedBy.id)}</CodeLink> on{" "}
            {formatDateTime(t.reversedBy.occurredAt)}: {t.reversedBy.reason}
          </p>
        )}
        {!allowed && !t.reversedBy && (
          <p className="text-sm">
            The {ROLES[user.role]} role cannot reverse transactions. Ask a Shift Supervisor or the Warehouse Manager.
          </p>
        )}
        {preview && !preview.ok && !t.reversedBy && <p className="text-sm">Cannot be reversed: {preview.reason}</p>}
        {preview?.ok && (
          <div className="space-y-3">
            <p className="text-sm">
              This will move {formatNumber(t.quantity)} {t.uom} of {t.sku.code} from <strong>{t.toLocation.code}</strong> back to{" "}
              <strong>{t.fromLocation.code}</strong>
              {t.fromStatus && ` as ${words(t.fromStatus).toLowerCase()}`}.
            </p>
            <ReverseForm transactionId={t.id} label={formatTxId(t.id)} />
          </div>
        )}
      </Section>
    </>
  );
}
