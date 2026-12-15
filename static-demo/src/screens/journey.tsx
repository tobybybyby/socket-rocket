/** Product Journey: from a product, licence plate, order or ASN code to where it is and what was recorded. */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { DataGrid } from "@/components/data-grid";
import { PageHeader, Section, Facts } from "@/components/page-parts";
import type { FindResult } from "@/server/twin/records";
import { gridRows, loadData, useTables, when } from "../data";
import { ErrorNote, Loading } from "./common";

export function Journey() {
  const { data, error } = useTables();
  const router = useRouter();
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const [result, setResult] = useState<{ q: string; found: FindResult | null } | null>(null);
  useEffect(() => {
    let live = true;
    const key = q.trim().toLowerCase();
    if (!key) return;
    loadData<Record<string, FindResult>>("twin-follow.json").then((all) => live && setResult({ q, found: all[key] ?? null }), () => live && setResult({ q, found: null }));
    return () => { live = false; };
  }, [q]);
  const found: FindResult | null | undefined = !q.trim() ? undefined : result?.q === q ? result.found : undefined;
  const sku = useMemo(() => data?.skus.find((s) => String(s.code).toLowerCase() === q.trim().toLowerCase()), [data, q]);
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;
  const suggestions = data.skus.slice(0, 6).map((s) => String(s.code));
  return (
    <>
      <PageHeader title="Product Journey" description="Follow a SKU, licence plate, order or ASN through the recorded movements of the synthetic dataset." />
      <form key={q} className="panel flex flex-wrap items-end gap-2 p-3" onSubmit={(e) => { e.preventDefault(); router.push(`/journey?q=${encodeURIComponent(String(new FormData(e.currentTarget).get("code") ?? "").trim())}`); }}>
        <label className="grid gap-1 text-xs text-muted-foreground">Code
          <input name="code" defaultValue={q} list="journey-codes" placeholder="SKU, LPN, order or ASN" className="field w-72 text-foreground" />
        </label>
        <datalist id="journey-codes">{data.skus.map((s) => <option key={String(s.code)} value={String(s.code)}>{String(s.name)}</option>)}</datalist>
        <button className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">Follow</button>
        <p className="w-full text-xs text-muted-foreground">Try {suggestions.map((c) => <Link key={c} href={`/journey?q=${encodeURIComponent(c)}`} className="mr-2 font-medium text-primary hover:underline">{c}</Link>)}</p>
      </form>
      {!q.trim() && <p className="text-sm text-muted-foreground">Enter a code to see where it is and what happened to it.</p>}
      {q.trim() && found === undefined && <Loading what="the recorded movements" />}
      {q.trim() && found === null && <p className="panel p-4 text-sm">Nothing is recorded under “{q}” in the demonstration dataset.</p>}
      {sku && (
        <Section title={`${sku.code} · ${sku.name}`} description="Product master data">
          <div className="p-3"><Facts items={[["Brand", String(sku.brand ?? "–")], ["Family", String(sku.family)], ["Subcategory", String(sku.subcategory ?? "–")], ["Per carton", String(sku.perCarton ?? "–")], ["Per pallet", String(sku.perPallet ?? "–")], ["Supplier", String(sku.supplier ?? "–")]]} /></div>
        </Section>
      )}
      {found && (
        <>
          <Section title={found.label} description={`${found.kind} · ${found.total.toLocaleString("en-US")} recorded movements`}>
            <div className="space-y-2 p-3 text-sm">
              <p><b>Now at:</b> {found.locations.length ? found.locations.join(", ") : "no location holds it"}</p>
              {found.progress.current && <p><b>Latest stage:</b> {found.progress.current}{found.progress.next ? ` · next: ${found.progress.next}` : ""}</p>}
              <p><Link href="/map" className="font-medium text-primary hover:underline">Open the Digital Twin</Link> and use Follow Product with this code to watch it move.</p>
            </div>
          </Section>
          <Section title="Recorded stages" description="Oldest first, from the append-only ledger of the dataset.">
            <div className="p-3"><DataGrid name={`journey-${q}`} rows={gridRows(found.stages.map((s, i) => ({ id: i, at: s.at, type: s.type, from: s.from, to: s.to, lpn: s.lpn, quantity: s.quantity, uom: s.uom, by: s.by, reference: s.reference, waitedMin: s.sincePreviousMin })))} columns={[{ key: "at", label: "Time" }, { key: "type", label: "Movement", type: "badge", filter: true }, { key: "from", label: "From" }, { key: "to", label: "To" }, { key: "lpn", label: "LPN" }, { key: "quantity", label: "Qty", type: "number" }, { key: "uom", label: "UoM" }, { key: "by", label: "By" }, { key: "reference", label: "Reference" }, { key: "waitedMin", label: "Minutes since previous", type: "number" }]} /></div>
          </Section>
        </>
      )}
      <p className="text-xs text-muted-foreground">Dataset generated {when(data.meta.generatedAt)}. {data.meta.label}.</p>
    </>
  );
}
