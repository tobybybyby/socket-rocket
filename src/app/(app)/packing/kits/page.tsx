import { ActionDialog } from "@/components/inbound/forms";
import { Grid } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, Section } from "@/components/page-parts";
import { getDb } from "@/server/db";

export const metadata = { title: "Kit catalogue" };

export default async function KitCatalogue() {
  const db = await getDb();
  const kits = await db.sku.findMany({ where: { pickType: "KIT" }, include: { kitSpec: true }, orderBy: { code: "asc" } });
  const parts = await db.kitComponent.findMany({ include: { component: true }, orderBy: { id: "asc" } });
  return (
    <>
      <ModuleHeader module="packing" current="/packing/kits" title="Kit catalogue and bill of materials" description="Synthetic demonstration kits. They are not certified installation sets." />
      <div className="grid gap-4 xl:grid-cols-2">
        {kits.map((k) => (
          <Section key={k.id} title={`${k.code} · ${k.name}`} description={`Version ${k.kitSpec?.version}`}>
            <div className="space-y-3">
              <Facts
                items={[
                  ["Description", k.description],
                  ["Labels", k.kitSpec?.labels ?? "–"],
                  ["Packaging", k.kitSpec?.packaging ?? "–"],
                  ["Expected weight", `${k.kitSpec?.expectedWeightKg} kg`],
                  ["Assembly benchmark", `${k.kitSpec?.assemblyMinutes} min`],
                ]}
              />
              <Grid
                head={["Component", "Description", "Quantity", ""]}
                empty="No components."
                rows={parts
                  .filter((p) => p.kitSkuId === k.id)
                  .map((p) => [
                    <CodeLink key="c" href={`/products/${p.component.code}`}>{p.component.code}</CodeLink>,
                    p.component.name,
                    p.quantity,
                    <ActionDialog key="e" op="o.bom" data={{ id: p.id }} label="Change" title={`${k.code}: ${p.component.code}`} submit="Save">
                      <Field label="Quantity per kit"><input type="number" name="quantity" min={1} max={100} defaultValue={p.quantity} required className="field" /></Field>
                    </ActionDialog>,
                  ])}
              />
            </div>
          </Section>
        ))}
      </div>
    </>
  );
}
