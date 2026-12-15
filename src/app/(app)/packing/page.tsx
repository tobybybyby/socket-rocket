import { Grid, hhmm, Stat, Stats } from "@/components/inbound/parts";
import { ExceptionList } from "@/components/outbound/exception-list";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { words } from "@/domain/labels";
import { appNow, getDb } from "@/server/db";
import { awaitingQc } from "@/server/outbound/packing";
import { kpis, resources } from "@/server/outbound/views";

export const metadata = { title: "Packing overview" };

export default async function PackingOverview() {
  const db = await getDb();
  const now = await appNow();
  const [units, exceptions, measures, people] = await Promise.all([
    db.handlingUnit.findMany({ where: { kind: { not: "LOAD" } }, include: { order: true }, orderBy: { id: "asc" } }),
    db.opsException.findMany({ where: { kind: { in: ["WEIGHT_DISCREPANCY", "QC_REJECT", "KIT_WEIGHT"] } }, orderBy: [{ resolvedAt: "asc" }, { id: "desc" }], take: 40 }),
    kpis(db, now),
    resources(db),
  ]);
  const cartons = units.filter((u) => u.kind === "CARTON");
  const waiting = cartons.filter((u) => u.status === "PICKED" && !u.packStartedAt);
  const packing = cartons.filter((u) => u.status === "PICKED" && u.packStartedAt);
  const rework = cartons.filter((u) => u.firstPass === false);
  const reworkMinutes = rework.flatMap((u) => (u.packStartedAt && u.packedAt ? [(u.packedAt.getTime() - u.packStartedAt.getTime()) / 60_000] : []));
  const yieldKpi = measures.find((k) => k.key === "firstPass")!;
  const rate = measures.find((k) => k.key === "packing")!;

  return (
    <>
      <ModuleHeader module="packing" current="/packing" description="Loose items are counted, weighed and sealed. Full cartons, coils, pallets and kits go straight to the final check." />
      <Stats>
        <Stat label="Cartons waiting" value={waiting.length} href="/packing/station" tone={waiting.length > 20 ? "warning" : "neutral"} />
        <Stat label="At a station" value={packing.length} href="/packing/station" />
        <Stat label="Packed" value={cartons.filter((u) => u.packedAt).length} />
        <Stat label="Waiting for final check" value={units.filter(awaitingQc).length} href="/packing/qc" />
        <Stat label="Weight discrepancies" value={exceptions.filter((e) => e.kind === "WEIGHT_DISCREPANCY" && !e.resolvedAt).length} tone={exceptions.some((e) => e.kind === "WEIGHT_DISCREPANCY" && !e.resolvedAt) ? "danger" : "neutral"} />
        <Stat label="Needed rework" value={rework.length} note={reworkMinutes.length ? `${(reworkMinutes.reduce((a, b) => a + b, 0) / reworkMinutes.length).toFixed(1)} min on average` : undefined} />
        <Stat label="First-pass yield today" value={yieldKpi.value ?? "–"} unit="%" definition={yieldKpi.definition} />
        <Stat label="Cartons per labour hour" value={rate.value ?? "–"} definition={rate.definition} />
      </Stats>
      <Section title="Stations" description="Two packing stations; the scale and label printer are simulated.">
        <Grid
          head={["Packer", "Activity", "Since"]}
          empty="No packing staff."
          rows={people.filter((p) => p.role === "PACKING_VAS_OPERATOR").map((p) => [p.name, p.task ? <CodeLink key="t" href={p.href}>{p.task}</CodeLink> : p.status, hhmm(p.since)])}
        />
      </Section>
      <Section title={`Backlog (${waiting.length + packing.length} cartons)`}>
        <Grid
          head={["Carton", "Order", "State", "Picked"]}
          empty="No carton is waiting."
          rows={[...packing, ...waiting].slice(0, 40).map((u) => [
            <CodeLink key="u" href={`/packing/station?unit=${u.code}`}>{u.code}</CodeLink>,
            <CodeLink key="o" href={`/orders/${u.order!.orderNo}`}>{u.order!.orderNo}</CodeLink>,
            u.packStartedAt ? "At a station" : words(u.status),
            hhmm(u.pickedAt),
          ])}
        />
      </Section>
      <Section title="Discrepancies and rework">
        <ExceptionList rows={exceptions} />
      </Section>
    </>
  );
}
