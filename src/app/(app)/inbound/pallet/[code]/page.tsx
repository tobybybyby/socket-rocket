import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LpnLabel } from "@/components/inbound/label";
import { Grid, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { QC_CHECKS, QC_OUTCOMES, type QcCheck, type QcOutcome } from "@/domain/inbound";
import { words } from "@/domain/labels";
import { getDb } from "@/server/db";
import { auditFor } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Inbound pallet" };

export default async function PalletPage({ params }: PageProps<"/inbound/pallet/[code]">) {
  await requireUser();
  const db = await getDb();
  const code = decodeURIComponent((await params).code).toUpperCase();
  const p = await db.inboundPallet.findUnique({ where: { code }, include: { line: { include: { sku: true, inboundOrder: { include: { supplier: true } } } } } });
  if (!p) notFound();
  const { sku, inboundOrder: asn } = p.line;
  const [lot, parent, children, photos, trail, people] = await Promise.all([
    p.lotId ? db.lot.findUnique({ where: { id: p.lotId } }) : null,
    p.parentId ? db.inboundPallet.findUnique({ where: { id: p.parentId } }) : null,
    db.inboundPallet.findMany({ where: { parentId: p.id } }),
    db.attachment.findMany({ where: { entityType: "Pallet", entityId: p.code }, select: { id: true, name: true, createdAt: true } }),
    auditFor(db, "Pallet", p.code),
    db.user.findMany({ select: { id: true, name: true } }),
  ]);
  const balances = p.lpnCode ? await db.inventoryBalance.findMany({ where: { lpn: { code: p.lpnCode } }, include: { location: true } }) : [];
  const outcome = p.qcStatus === "PENDING" ? "Pending" : p.qcStatus === "IN_PROGRESS" ? "In progress" : QC_OUTCOMES[p.qcStatus as QcOutcome];

  return (
    <div className="space-y-4">
      <PageHeader title={`${p.code}${p.lpnCode && p.lpnCode !== p.code ? ` · ${p.lpnCode}` : ""}`} description={`${sku.code} · ${sku.name}`}>
        <Word>{outcome}</Word>
      </PageHeader>
      <SubNav module="inbound" current="" />

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Section title="Receiving record">
          <Facts
            items={[
              ["ASN", <CodeLink key="a" href={`/inbound/asn/${asn.asnNo}`}>{asn.asnNo}</CodeLink>],
              ["Supplier", asn.supplier.name],
              ["Purchase order", asn.poNo || "–"],
              ["Lot", lot?.lotNo ?? p.line.lotNo ?? "–"],
              ["Received", p.receivedQty === null ? "Not yet" : `${p.receivedQty} ${sku.baseUom} in ${p.cartons} cartons`],
              ["Weight", p.weightKg ? `${Math.round(p.weightKg)} kg` : "–"],
              ["Unloaded", when(p.unloadedAt)],
              ["Receiving confirmed", when(p.receivedAt)],
              ["Available", when(p.availableAt)],
              ["Now at", balances.map((b) => `${b.location.code} (${words(b.status)})`).join(", ") || p.stagingCode || "–"],
              ["Split from", parent ? <CodeLink key="p" href={`/inbound/pallet/${parent.code}`}>{parent.code}</CodeLink> : "–"],
              ["Split into", children.length ? <span key="c" className="flex flex-wrap gap-2">{children.map((c) => <CodeLink key={c.id} href={`/inbound/pallet/${c.code}`}>{c.code}</CodeLink>)}</span> : "–"],
            ]}
          />
        </Section>
        <Section title={p.qcCompletedAt ? "Licence plate label" : "Temporary receiving label"}>
          <LpnLabel
            code={p.lpnCode ?? p.code}
            rows={[
              ["SKU", sku.code],
              ["Item", sku.name],
              ["Lot", lot?.lotNo ?? "–"],
              ["Quantity", `${p.qcCompletedAt ? p.acceptedQty || p.heldQty : (p.receivedQty ?? p.plannedQty)} ${sku.baseUom}`],
              ["Received", when(p.receivedAt)],
              ["Supplier / PO", `${asn.supplier.code} · ${asn.poNo}`],
              ["ASN", asn.asnNo],
              ["Condition", p.qcCompletedAt ? (p.acceptedQty ? "Good" : "Held") : "Not inspected"],
            ]}
          />
        </Section>
      </div>

      <Section title="Inspection">
        <Facts
          items={[
            ["Inspector", people.find((u) => u.id === p.inspectorId)?.name ?? "–"],
            ["Started", when(p.qcStartedAt)],
            ["Completed", when(p.qcCompletedAt)],
            ["Inspected / accepted / held", p.inspectedQty === null ? "–" : `${p.inspectedQty} / ${p.acceptedQty} / ${p.heldQty}`],
            ["Sampled", p.sampled ? "Yes" : p.sampleRequired ? "Required" : "Not required"],
            ["Checks passed", p.checklist ? p.checklist.split(",").map((c) => QC_CHECKS[c as QcCheck]).join(", ") : "–"],
            ["Defect category", p.defectCategory ?? "–"],
            ["Comments", p.comments ?? "–"],
          ]}
        />
        {photos.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-3">
            {photos.map((f) => (
              <a key={f.id} href={`/api/attachments/${f.id}`} target="_blank" rel="noreferrer" className="block">
                {/* eslint-disable-next-line @next/next/no-img-element -- stored evidence, served from the database */}
                <img src={`/api/attachments/${f.id}`} alt={`Evidence: ${f.name}`} className="h-32 rounded-md border" />
              </a>
            ))}
          </div>
        )}
      </Section>

      <Section title="History">
        <Grid head={["When", "Who", "Action", "Detail"]} empty="No history recorded." rows={trail.map((e) => [when(e.occurredAt), `${e.user.name} (${e.role ?? "–"})`, words(e.action), [e.detail, e.reason].filter(Boolean).join(" · ") || "–"])} />
      </Section>
    </div>
  );
}
