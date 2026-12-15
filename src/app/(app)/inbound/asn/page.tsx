import type { Metadata } from "next";
import { ActionDialog } from "@/components/inbound/forms";
import { Grid, localValue, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, PageHeader, Section } from "@/components/page-parts";
import { words } from "@/domain/labels";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "ASN management" };

export default async function AsnList() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const [orders, suppliers] = await Promise.all([
    db.inboundOrder.findMany({ include: { supplier: true, lines: true, appointments: true }, orderBy: { id: "desc" }, take: 200 }),
    db.supplier.findMany({ include: { skus: { where: { active: true }, orderBy: { code: "asc" } } }, orderBy: { code: "asc" } }),
  ]);
  const create = can(user.role, "yard.manage") || can(user.role, "inventory.receive");

  return (
    <div className="space-y-4">
      <PageHeader title="Advance shipping notices" description="What each supplier says is coming. Cartons, pallets and weight are derived from the product master.">
        {create && (
          <ActionDialog op="createAsn" label="New ASN" title="Create an ASN" submit="Create ASN" variant="default" size="lg">
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-sm">
                ASN number
                <input name="asnNo" placeholder="Automatic" className="field" />
              </label>
              <label className="grid gap-1 text-sm">
                Purchase order
                <input name="poNo" required className="field" />
              </label>
              <label className="grid gap-1 text-sm">
                Expected arrival
                <input type="datetime-local" name="expectedAt" required defaultValue={localValue(new Date(now.getTime() + 86_400_000))} className="field" />
              </label>
              <label className="grid gap-1 text-sm">
                Expected vehicle
                <input name="plate" placeholder="Registration" className="field" />
              </label>
              <label className="grid gap-1 text-sm">
                Supplier
                <select name="supplierId" required className="field">
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                Delivery form
                <select name="method" className="field">
                  <option value="PALLETISED">Palletised</option>
                  <option value="FLOOR_LOADED">Floor-loaded</option>
                </select>
              </label>
            </div>
            {[1, 2, 3].map((n) => (
              <fieldset key={n} className="grid grid-cols-[1fr_6.5rem_5rem] gap-2">
                <legend className="mb-1 text-xs font-semibold text-muted-foreground">Line {n}{n > 1 ? " (optional)" : ""}</legend>
                <select name={`sku${n}`} required={n === 1} aria-label={`Line ${n} product`} className="field min-w-0" defaultValue="">
                  <option value="">Product…</option>
                  {suppliers.map((s) => (
                    <optgroup key={s.id} label={s.code}>
                      {s.skus.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.code} ({k.unitsPerPallet}/pallet)
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <input name={`lot${n}`} aria-label={`Line ${n} lot`} placeholder="Lot" className="field" />
                <input type="number" name={`qty${n}`} aria-label={`Line ${n} quantity`} placeholder="Qty" min={1} required={n === 1} className="field" />
              </fieldset>
            ))}
          </ActionDialog>
        )}
      </PageHeader>
      <SubNav module="inbound" current="/inbound/asn" />
      <Section title={`ASNs (${orders.length})`}>
        <Grid
          head={["ASN", "Purchase order", "Supplier", "Expected", "Pallets", "Weight", "Vehicle", "Delivery form", "Appointment", "Status"]}
          empty="No ASN yet."
          rows={orders.map((o) => {
            const booked = o.appointments.find((a) => a.status !== "CANCELLED");
            return [
              <CodeLink key="a" href={`/inbound/asn/${o.asnNo}`}>{o.asnNo}</CodeLink>,
              o.poNo || "–",
              o.supplier.code,
              when(o.expectedAt),
              o.lines.reduce((n, l) => n + l.expectedPallets, 0),
              o.shipmentKg ? `${Math.round(o.shipmentKg).toLocaleString("en-US")} kg` : "–",
              o.vehiclePlate ?? "–",
              words(o.unloadMethod),
              booked ? `${booked.dockCode} · ${when(booked.startsAt)}` : "Not booked",
              <Word key="s">{words(o.status)}</Word>,
            ];
          })}
        />
      </Section>
    </div>
  );
}
