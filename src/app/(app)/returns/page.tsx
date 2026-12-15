import type { Metadata } from "next";
import Link from "next/link";
import { dong, hours, Meter, num } from "@/components/control/parts";
import { Grid, Stat, Stats } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section, Sparkline } from "@/components/page-parts";
import { RETURN_TYPES } from "@/domain/control";
import { appNow, getDb } from "@/server/db";
import { syncExceptions } from "@/server/control/exception-centre";
import { returnsOverview, stageName } from "@/server/control/views";

export const metadata: Metadata = { title: "Reverse Logistics Overview" };

export default async function ReverseLogistics() {
  const [db, now] = [await getDb(), await appNow()];
  await syncExceptions(db, now);
  const v = await returnsOverview(db, now);
  const maxReason = Math.max(1, ...v.reasons.values());
  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns" title="Reverse Logistics Overview" description="Returns, quarantine, supplier claims and vendor returns. Pieces and coils are never added together." />
      <Stats>
        <Stat label="Open returns" value={v.open.length} note={v.openUnits} href="/returns/list" />
        <Stat label="Awaiting receipt" value={v.awaitingReceipt} unit="returns" href="/returns/receiving" />
        <Stat label="Awaiting inspection" value={v.awaitingInspection} unit="holding units" href="/returns/inspection" tone={v.awaitingInspection ? "warning" : "neutral"} />
        <Stat label="Quarantined" value={num(v.quarantine.pieces)} unit="pc" note={`${num(v.quarantine.coils)} coils · ${v.quarantine.cartons} cartons · ${num(v.quarantine.pallets, 1)} pallets`} href="/returns/quarantine" />
        <Stat label="Damaged value on hold" value={num(v.defectiveValueVnd / 1_000_000, 1)} unit="M ₫" href="/returns/quarantine" />
        <Stat label="Vendor-return area" value={`${num(v.area.utilisationPct, 1)}%`} note={`${num(v.area.usedM2, 1)} of ${v.area.areaM2} m²`} href="/returns/rtv" tone={v.area.utilisationPct >= v.area.warnPct ? "warning" : "success"} />
        <Stat label="Overdue return cases" value={v.overdueReturns.length} href="/returns/list" tone={v.overdueReturns.length ? "danger" : "success"} />
        <Stat label="Open supplier claims" value={v.openClaims.length} note={`Claimed ${dong(v.supplierValueVnd)} · recovered ${dong(v.recoveredVnd)}`} href="/returns/rma" />
      </Stats>

      <Section title="Return pipeline" description="Open a stage to see its cases. Handling units are held units not yet dispositioned.">
        <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-7">
          {v.pipeline.map((p, i) => (
            <li key={p.label}>
              <Link href={p.label === "Closed" ? "/returns/history" : `/returns/list?stage=${p.stages.join(",")}`} className="panel flex h-full flex-col gap-1 p-3 text-xs hover:bg-muted/50">
                <span className="font-semibold">{i + 1}. {p.label}</span>
                <span className="text-2xl font-semibold tabular-nums">{p.cases}</span>
                <span className="text-muted-foreground">{p.units}</span>
                <span>{p.handlingUnits} handling units · {p.waiting} waiting</span>
                <span className="text-muted-foreground">Average {hours(p.averageHours)} · oldest {hours(p.oldestHours)}</span>
                <span className="text-muted-foreground">{p.department}{p.exceptions ? ` · ${p.exceptions} exceptions` : ""}</span>
              </Link>
            </li>
          ))}
        </ol>
      </Section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Where defects arose" description="Only an inspected supplier-inbound defect is attributed to a supplier.">
          <Grid head={["Origin", "Holds", "Quantity", "Value"]} empty="No holds recorded." rows={v.bySource.map((s) => [s.label, s.holds, s.units, dong(s.valueVnd)])} />
        </Section>
        <div className="space-y-4">
          <Section title="Return reasons">
            {v.reasons.size ? (
              <div className="space-y-2">
                {[...v.reasons].map(([type, n]) => <Meter key={type} label={RETURN_TYPES[type as keyof typeof RETURN_TYPES] ?? type} value={n} max={maxReason} text={`${n}`} />)}
              </div>
            ) : <p className="text-sm text-muted-foreground">No returns yet.</p>}
          </Section>
          <Section title="Case ageing (open)">
            <div className="space-y-2">{v.ageing.map((a, i) => <Meter key={a.label} label={a.label} value={a.cases} max={Math.max(1, v.open.length)} text={`${a.cases}`} tone={i > 1 ? "warning" : "info"} />)}</div>
          </Section>
          <Section title="Return requests, last 8 weeks" description={v.trend.join(" · ")}>
            <Sparkline points={v.trend} label={`Return requests by week: ${v.trend.join(", ")}`} />
          </Section>
          <Section title="Recovery and severity">
            <p className="text-sm">Supplier-attributable value claimed {dong(v.supplierValueVnd)}, approved {dong(v.approvedVnd)}, recovered {dong(v.recoveredVnd)}{v.approvedVnd ? ` (${num((v.recoveredVnd / v.approvedVnd) * 100)}% of approved)` : ""}.</p>
            <p className="mt-2 text-sm">Open exceptions: {v.severity.map((s) => `${s.count} ${s.severity}`).join(" · ")}. <Link href="/exceptions" className="text-primary underline">Exception Centre</Link></p>
          </Section>
        </div>
      </div>

      <Section title="Latest open cases">
        <Grid head={["Return", "Customer", "Order", "Stage", "Goods"]} empty="No open returns." rows={v.open.slice(0, 8).map((r) => [<CodeLink key="n" href={`/returns/case/${r.rmaNo}`}>{r.rmaNo}</CodeLink>, r.customer?.name, r.orderNo ?? "–", stageName(r.stage), r.detail ?? "–"])} />
      </Section>
    </div>
  );
}
