import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { visitWord } from "@/components/inbound/visit";
import { Grid, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { words } from "@/domain/labels";
import { getDb } from "@/server/db";
import { asnDetail, auditFor } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "ASN" };

export default async function AsnPage({ params }: PageProps<"/inbound/asn/[asnNo]">) {
  await requireUser();
  const db = await getDb();
  const detail = await asnDetail(db, decodeURIComponent((await params).asnNo).toUpperCase());
  if (!detail) notFound();
  const { order, lines } = detail;
  const trail = await auditFor(db, "ASN", order.asnNo);

  return (
    <div className="space-y-4">
      <PageHeader title={order.asnNo} description={`${order.supplier.name} · ${order.poNo || "no purchase order"}`}>
        <Word>{words(order.status)}</Word>
      </PageHeader>
      <SubNav module="inbound" current="/inbound/asn" />

      <Section title="Shipment">
        <Facts
          items={[
            ["Expected arrival", when(order.expectedAt)],
            ["Expected vehicle", order.vehiclePlate ?? "Not given"],
            ["Delivery form", `${words(order.unloadMethod)} · ${order.packaging}`],
            ["Shipment weight", order.shipmentKg ? `${Math.round(order.shipmentKg).toLocaleString("en-US")} kg` : "Not given"],
            ["Appointment", order.appointments.map((a) => `${a.dockCode} ${when(a.startsAt)} (${words(a.status)})`).join("; ") || "Not booked"],
            ["Vehicle visits", order.visits.length ? <span className="flex flex-wrap gap-2">{order.visits.map((v) => <CodeLink key={v.id} href={`/yard/visit/${v.id}`}>{v.plateNo} ({visitWord(v)})</CodeLink>)}</span> : "Not arrived"],
          ]}
        />
      </Section>

      <Section title="Lines">
        <Grid
          head={["SKU", "Lot", "Expected", "UoM", "Cartons", "Pallets"]}
          empty="No lines."
          rows={lines.map((l) => [<CodeLink key="s" href={`/products/${l.sku.code}`}>{l.sku.code}</CodeLink>, l.lotNo ?? "Set at receiving", l.expectedQty, l.sku.baseUom, l.expectedCartons, l.expectedPallets])}
        />
      </Section>

      <Section
        title="Receiving reconciliation"
        description="Received = accepted + held + awaiting inspection. Goods not delivered are never counted as stock; they show as outstanding, or short once receiving is closed."
      >
        <Grid
          head={["SKU", "Expected", "Received", "Accepted", "Held", "Awaiting QC", "Outstanding", "Short", "Excess", "Discrepancy reason"]}
          empty="No lines."
          rows={lines.map((l) => [l.sku.code, l.expectedQty, l.received, l.accepted, l.held, l.pending, l.outstanding, l.short, l.excess, l.discrepancyReason ?? "–"])}
        />
      </Section>

      <Section title="Pallets">
        <Grid
          head={["Receiving ID", "Licence plate", "SKU", "Quantity", "Unloaded", "Available"]}
          empty="No pallet unloaded yet."
          rows={lines.flatMap((l) =>
            l.pallets.map((p) => [<CodeLink key="p" href={`/inbound/pallet/${p.code}`}>{p.code}</CodeLink>, p.lpnCode ?? "Not yet", l.sku.code, p.receivedQty ?? "Not received", when(p.unloadedAt), when(p.availableAt)]),
          )}
        />
      </Section>

      <Section title="History">
        <Grid head={["When", "Who", "Action", "Detail"]} empty="No history recorded." rows={trail.map((e) => [when(e.occurredAt), `${e.user.name} (${e.role ?? "–"})`, words(e.action), e.detail ?? e.reason ?? "–"])} />
      </Section>
    </div>
  );
}
