import type { Metadata } from "next";
import { visitWord } from "@/components/inbound/visit";
import { Grid, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, PageHeader, Section } from "@/components/page-parts";
import { duration, minutesBetween } from "@/domain/inbound";
import { getDb } from "@/server/db";
import { onSite, unloadedPallets, visits } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Vehicle history" };

export default async function VehicleHistory() {
  await requireUser();
  const all = (await visits(await getDb())).filter((v) => !onSite(v));
  return (
    <div className="space-y-4">
      <PageHeader title="Vehicle history" description="Every departed vehicle with the time spent at each step. Vehicles leave independently of inspection and put-away." />
      <SubNav module="yard" current="/yard/history" />
      <Section title={`Departed visits (${all.length})`}>
        <Grid
          head={["Vehicle", "Status", "ASN and supplier", "Gate in", "Arrival vs slot", "Gate", "Queue", "Unloading", "Dock occupancy", "Turnaround", "Pallets"]}
          empty="No vehicle has left yet."
          rows={all.map((v) => {
            const deviation = v.appointment ? minutesBetween(v.appointment.startsAt, v.gateInAt) : null;
            return [
              <CodeLink key="v" href={`/yard/visit/${v.id}`}>{v.plateNo}</CodeLink>,
              <Word key="s">{visitWord(v)}</Word>,
              v.inboundOrder ? `${v.inboundOrder.asnNo} · ${v.inboundOrder.supplier.name}` : "–",
              when(v.gateInAt),
              deviation === null ? "–" : deviation > 0 ? `${duration(deviation)} late` : `${duration(-deviation)} early`,
              duration(minutesBetween(v.gateInAt, v.checkedInAt)),
              duration(minutesBetween(v.checkedInAt, v.dockedAt)),
              duration(minutesBetween(v.unloadStartedAt, v.unloadEndedAt)),
              duration(minutesBetween(v.dockedAt, v.dockReleasedAt)),
              duration(minutesBetween(v.gateInAt, v.departedAt)),
              unloadedPallets(v),
            ];
          })}
        />
      </Section>
    </div>
  );
}
