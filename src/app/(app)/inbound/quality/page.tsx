import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, PhotoField } from "@/components/inbound/forms";
import { Grid, Stat, Stats, SubNav, when } from "@/components/inbound/parts";
import { CodeLink, Empty, PageHeader, Section } from "@/components/page-parts";
import { DEFECT_CATEGORIES, duration, INBOUND, minutesBetween, QC_CHECKS, QC_OUTCOMES } from "@/domain/inbound";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { average, inboundPallets, passRate } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Quality inspection" };

export default async function Quality() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const pallets = await inboundPallets(db);
  const inspect = can(user.role, "inventory.hold");
  const active = pallets.filter((p) => p.qcStatus === "IN_PROGRESS").reverse();
  const queue = pallets.filter((p) => p.receivedAt && p.qcStatus === "PENDING").reverse();
  const done = pallets.filter((p) => p.qcCompletedAt).sort((a, b) => b.qcCompletedAt!.getTime() - a.qcCompletedAt!.getTime());
  const rate = passRate(pallets);
  const minutes = average(pallets.map((p) => minutesBetween(p.qcStartedAt, p.qcCompletedAt)));
  // Sampling coverage: one pallet of every SKU and lot on an ASN.
  const groups = new Map<string, { required: boolean; sampled: boolean }>();
  for (const p of pallets.filter((x) => x.receivedAt && !x.parentId)) {
    const key = `${p.line.inboundOrder.asnNo} ${p.line.sku.code} ${p.lotId}`;
    const g = groups.get(key) ?? { required: false, sampled: false };
    groups.set(key, { required: g.required || p.sampleRequired, sampled: g.sampled || p.sampled });
  }
  const sampled = [...groups.values()].filter((g) => g.sampled).length;
  const unsampled = [...groups.entries()].filter(([, g]) => !g.sampled).map(([k]) => k.split(" ").slice(0, 2).join(" "));

  return (
    <div className="space-y-4">
      <PageHeader title="Quality inspection" description="Every pallet is checked from outside; one pallet of each SKU and lot is opened and sampled." />
      <SubNav module="inbound" current="/inbound/quality" />
      <Stats>
        <Stat label="Awaiting inspection" value={queue.length} unit="pallets" tone={queue.length > 5 ? "warning" : "neutral"} />
        <Stat label="In progress" value={active.length} unit="pallets" tone="info" />
        <Stat label="Pass rate" value={rate.value === null ? "–" : `${rate.value}%`} note={`Carton equivalents · ${rate.n} pallets`} definition="Accepted quantity ÷ inspected quantity, both converted to cartons." />
        <Stat label="Average inspection" value={duration(minutes.value)} note={`${minutes.n} pallets · planning value ${INBOUND.inspectMinutes} min`} />
        <Stat label="Sampling coverage" value={groups.size ? `${sampled} of ${groups.size}` : "–"} note={unsampled.length ? `Open: ${unsampled.slice(0, 2).join(", ")}${unsampled.length > 2 ? "…" : ""}` : "Every SKU and lot sampled"} tone={unsampled.length ? "warning" : "success"} />
      </Stats>

      {active.map((p) => (
        <Section key={p.id} title={`Inspecting ${p.code} · ${p.line.sku.code}`} description={`${p.line.sku.name} · ${p.receivedQty} ${p.line.sku.baseUom} in ${p.cartons} cartons of ${p.line.sku.unitsPerCarton} · ${p.line.inboundOrder.asnNo} · at ${p.stagingCode} · started ${duration(minutesBetween(p.qcStartedAt, now))} ago`}>
          {inspect ? (
            <ActionForm op="qcComplete" data={{ id: p.id }} label="Submit inspection" size="lg" className="grid gap-4 lg:grid-cols-2">
              <fieldset className="grid content-start gap-1 sm:grid-cols-2 lg:grid-cols-1">
                <legend className="mb-1 text-sm font-semibold">Checklist</legend>
                {Object.entries(QC_CHECKS).map(([key, label]) => (
                  <label key={key} className="flex min-h-10 items-center gap-3 rounded-md border px-3 text-sm">
                    <input type="checkbox" name="check" value={key} className="size-5" /> {label}
                  </label>
                ))}
                <label className={`flex min-h-10 items-center gap-3 rounded-md border px-3 text-sm ${p.sampleRequired ? "border-tone-warning-fg bg-tone-warning" : ""}`}>
                  <input type="checkbox" name="sampled" required={p.sampleRequired} className="size-5" />
                  {p.sampleRequired ? "Sample opened and checked (required for this pallet)" : "Sample opened and checked (optional here)"}
                </label>
              </fieldset>
              <div className="grid content-start gap-3">
                <label className="grid gap-1 text-sm">
                  Outcome
                  <select name="outcome" required defaultValue="" className="field h-11 text-base">
                    <option value="" disabled>
                      Choose…
                    </option>
                    {Object.entries(QC_OUTCOMES).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-sm">
                  Held quantity in {p.line.sku.baseUom} (partial results; one carton = {p.line.sku.unitsPerCarton})
                  <input type="number" name="heldQty" min={0} max={p.receivedQty!} step={1} className="field h-11" placeholder="0" />
                </label>
                <label className="grid gap-1 text-sm">
                  Defect category (when anything is held)
                  <select name="defectCategory" defaultValue="" className="field h-11">
                    <option value="">None</option>
                    {DEFECT_CATEGORIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-sm">
                  Comments (required when anything is held)
                  <textarea name="comments" maxLength={300} rows={2} className="field h-auto py-2" />
                </label>
                <PhotoField />
              </div>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted-foreground">Being inspected. Your role can view the result when it is recorded.</p>
          )}
        </Section>
      ))}

      <Section title={`Inspection queue (${queue.length})`} description="Oldest first.">
        {queue.length === 0 ? (
          <Empty>Nothing is waiting for inspection.</Empty>
        ) : (
          <Grid
            head={["Receiving ID", "SKU", "Quantity", "ASN", "Staging", "Waiting", "Sample", ""]}
            empty=""
            rows={queue.map((p) => [
              <CodeLink key="c" href={`/inbound/pallet/${p.code}`}>{p.code}</CodeLink>,
              p.line.sku.code,
              `${p.receivedQty} ${p.line.sku.baseUom}`,
              p.line.inboundOrder.asnNo,
              p.stagingCode,
              duration(minutesBetween(p.receivedAt, now)),
              p.sampleRequired ? "Required" : "–",
              inspect ? <ActionForm key="a" op="qcStart" data={{ id: p.id }} label="Start inspection" /> : "–",
            ])}
          />
        )}
      </Section>

      <Section title="Recent results" actions={<Link href="/inbound/history" className="text-sm text-primary hover:underline">All inbound history</Link>}>
        <Grid
          head={["Receiving ID", "SKU", "Outcome", "Inspected", "Accepted", "Held", "Defect", "Completed", "Minutes"]}
          empty="No inspection recorded yet."
          rows={done.slice(0, 15).map((p) => [
            <CodeLink key="c" href={`/inbound/pallet/${p.code}`}>{p.code}</CodeLink>,
            p.line.sku.code,
            QC_OUTCOMES[p.qcStatus as keyof typeof QC_OUTCOMES],
            p.inspectedQty,
            p.acceptedQty,
            p.heldQty,
            p.defectCategory ?? "–",
            when(p.qcCompletedAt),
            minutesBetween(p.qcStartedAt, p.qcCompletedAt),
          ])}
        />
      </Section>
    </div>
  );
}
