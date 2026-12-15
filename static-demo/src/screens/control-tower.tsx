import { Map as MapIcon } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { Chart } from "@/components/analytics/chart";
import { PageHeader, Section, AlertList, KpiCard, type Alert } from "@/components/page-parts";
import { Stat, Stats } from "@/components/inbound/parts";
import { useData, useTables, when, type Tables } from "../data";
import { ErrorNote, Loading } from "./common";

const STAGES = ["RELEASED", "PARTIALLY_PICKED", "PACKING", "READY_FOR_STAGING", "STAGED", "LOADING", "DISPATCHED", "CLOSED"];

export function ControlTower() {
  const { data, error } = useTables();
  const twin = useData<{ snapshot: { kpi: Record<string, number | null>; clock: string } }>("twin.json");
  if (error) return <ErrorNote message={error} />;
  if (!data || !twin.data) return <Loading />;
  return <Tower t={data} kpi={twin.data.snapshot.kpi} />;
}

function Tower({ t, kpi }: { t: Tables; kpi: Record<string, number | null> }) {
  const byStage = useMemo(() => STAGES.map((s) => ({ label: s.replaceAll("_", " ").toLowerCase(), orders: t.orders.filter((o) => o.stage === s).length })), [t]);
  const lines = t.orders.reduce((n, o) => n + ((o.lines as unknown[])?.length ?? 0), 0);
  const dispatched = t.orders.filter((o) => o.dispatchedAt).length;
  const alerts: Alert[] = t.exceptions.filter((e) => e.status === "OPEN").slice(0, 8).map((e) => ({
    id: String(e.id), severity: e.severity === "CRITICAL" || e.severity === "critical" ? "critical" : "warning", title: String(e.detail ?? e.kind), entity: String(e.sku ?? e.location ?? e.kind), href: "/exceptions",
    department: String(e.department ?? e.module ?? "Operations"), since: when(e.openedAt), action: "Review the exception and assign an owner.",
  }));
  const moves = new Map<string, number>();
  for (const x of t.transactions) moves.set(String(x.type), (moves.get(String(x.type)) ?? 0) + 1);
  const movement = [...moves].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, movements]) => ({ label: label.toLowerCase().replaceAll("_", " "), movements }));
  const reserveOcc = kpi.reserveTotal ? Math.round(((kpi.reserveOccupied ?? 0) / kpi.reserveTotal) * 100) : null;
  return (
    <>
      <PageHeader title="Control Tower" description={`Warehouse picture for demonstration day ${t.meta.day}, frozen at ${when(t.meta.clock)}. ${t.meta.label}.`}>
        <Link href="/map" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"><MapIcon className="size-4" aria-hidden />Open Digital Twin</Link>
      </PageHeader>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Orders in the day" definition="Store orders generated for the demonstration working day." href="/orders/list" value={String(t.orders.length)} note={`${lines.toLocaleString("en-US")} order lines`} target="Design basis: 200 orders, 4,000 lines" />
        <KpiCard label="Dispatched" definition="Orders whose shipment has left the dock." href="/outbound/dispatch" value={String(dispatched)} unit="orders" note={`${Math.round((dispatched / Math.max(1, t.orders.length)) * 100)}% of the day's orders`} />
        <KpiCard label="Reserve occupancy" definition="Reserve pallet positions holding stock." href="/locations" value={reserveOcc === null ? null : String(reserveOcc)} unit="%" note={`${kpi.reserveOccupied ?? "–"} of ${kpi.reserveTotal ?? "–"} positions`} target="Warning above 85%" />
        <KpiCard label="Open exceptions" definition="Exceptions raised and not yet resolved." href="/exceptions" value={String(alerts.length)} tone={(kpi.critical ?? 0) > 0 ? "danger" : undefined} note={`${kpi.critical ?? 0} critical`} />
      </div>
      <Stats>
        <Stat label="Workers on shift" value={kpi.workers ?? "–"} href="/workforce" />
        <Stat label="Equipment working" value={kpi.equipment ?? "–"} href="/equipment" />
        <Stat label="Inbound docks in use" value={kpi.inboundDocks ?? "–"} href="/yard/board" />
        <Stat label="Outbound docks in use" value={kpi.outboundDocks ?? "–"} href="/yard/board" />
        <Stat label="Order progress" value={kpi.orderProgressPct ?? "–"} unit="%" href="/picking" />
      </Stats>
      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Orders by stage" description="Where today's orders are in the process.">
          <div className="p-3"><Chart kind="hbar" data={byStage} series={[{ key: "orders", label: "Orders" }]} x="label" height={260} summary="Number of orders in each fulfilment stage" /></div>
        </Section>
        <Section title="Stock movements by type" description="From the most recent 3,000 ledger postings of the dataset.">
          <div className="p-3"><Chart kind="hbar" data={movement} series={[{ key: "movements", label: "Movements" }]} x="label" height={260} summary="Count of ledger postings by movement type" /></div>
        </Section>
      </div>
      <Section title="Open exceptions"><div className="p-3"><AlertList alerts={alerts} /></div></Section>
    </>
  );
}
