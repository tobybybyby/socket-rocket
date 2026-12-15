import { ActionDialog } from "@/components/inbound/forms";
import { Grid } from "@/components/inbound/parts";
import { Badge, Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { appNow, getDb } from "@/server/db";
import { forwardLine } from "@/server/outbound/views";

export const metadata = { title: "Forward pick locations" };

const TONE = { green: "success", amber: "warning", red: "danger", blue: "info", purple: "special", grey: "neutral" } as const;

export default async function PickLocations() {
  const db = await getDb();
  const { faces, lanes } = await forwardLine(db, await appNow());
  return (
    <>
      <ModuleHeader module="replenishment" current="/replenishment/locations" title="Forward pick locations" description="Minimum and maximum are whole cartons per location. Lane depth is an assumption until measured." />
      <Section title={`Pallet faces and carton-flow lanes (${faces.length + lanes.length})`}>
        <Grid
          head={["Location", "SKU", "Units", "Cartons", "Min", "Max", "Reserved", "State", ""]}
          empty="No pick locations."
          rows={[...faces, ...lanes.filter((l) => l.skuCode)].map((l) => [
            <CodeLink key="c" href={`/locations/${l.code}`}>{l.code}</CodeLink>,
            l.skuCode,
            l.units,
            l.cartons,
            l.min,
            l.max,
            l.pending,
            <Badge key="s" tone={TONE[l.state]}>{l.note}</Badge>,
            <ActionDialog key="e" op="o.laneLimits" data={{ code: l.code }} label="Limits" title={`Refill limits of ${l.code}`} submit="Save">
              <Field label="Minimum cartons (refill at or below)"><input type="number" name="min" min={0} defaultValue={l.min} required className="field" /></Field>
              <Field label="Maximum cartons"><input type="number" name="max" min={1} defaultValue={l.max} required className="field" /></Field>
            </ActionDialog>,
          ])}
        />
      </Section>
    </>
  );
}
