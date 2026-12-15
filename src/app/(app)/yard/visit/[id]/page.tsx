import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VisitActions, visitWord } from "@/components/inbound/visit";
import { Grid, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { duration, minutesBetween, QC_OUTCOMES, refNo, VISIT_STATUS } from "@/domain/inbound";
import { words } from "@/domain/labels";
import { appNow, getDb } from "@/server/db";
import { auditFor, visitById } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Vehicle visit" };

export default async function VisitPage({ params }: PageProps<"/yard/visit/[id]">) {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const id = Number((await params).id);
  const v = Number.isInteger(id) ? await visitById(db, id) : null;
  if (!v) notFound();
  const trail = await auditFor(db, "Vehicle", String(v.id));
  const deviation = v.appointment ? minutesBetween(v.appointment.startsAt, v.gateInAt) : null;
  const running = (from: Date | null, to: Date | null) => duration(minutesBetween(from, to ?? (v.departedAt ? null : now)));
  const state = (s: string | null) => (s ? (VISIT_STATUS[s as keyof typeof VISIT_STATUS] ?? s) : null);

  return (
    <div className="space-y-4">
      <PageHeader title={`Vehicle ${v.plateNo}`} description={v.inboundOrder ? `${v.inboundOrder.asnNo} · ${v.inboundOrder.supplier.name}` : "No ASN matched"}>
        <Word>{visitWord(v)}</Word>
      </PageHeader>
      <SubNav module="yard" current="" />
      <VisitActions v={v} role={user.role} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Visit">
          <Facts
            columns={2}
            items={[
              ["Appointment", v.appointment ? `${refNo("APT", v.appointment.id)} · ${when(v.appointment.startsAt)}` : "None"],
              ["ASN", v.inboundOrder ? <CodeLink href={`/inbound/asn/${v.inboundOrder.asnNo}`}>{v.inboundOrder.asnNo}</CodeLink> : "–"],
              ["Dock", v.dockCode ?? "Not assigned"],
              ["Driver reference", v.driverRef ?? "–"],
              ["Seal", v.sealNo ?? "–"],
              ["Unloading crew", v.crew ? `${v.crew} with ${v.equipmentCode}` : "–"],
              ["Queue priority", `${v.priority}${v.priorityReason ? ` (${v.priorityReason})` : ""}`],
              ["Notes", v.notes ?? v.delayReason ?? "–"],
            ]}
          />
        </Section>
        <Section title="Times" description="Recorded moments and the intervals between them.">
          <Facts
            columns={2}
            items={[
              ["Gate in", when(v.gateInAt)],
              ["Arrival deviation", deviation === null ? "–" : `${duration(Math.abs(deviation))} ${deviation > 0 ? "late" : "early"}`],
              ["Checked in", when(v.checkedInAt)],
              ["Gate processing", running(v.gateInAt, v.checkedInAt)],
              ["Docked", when(v.dockedAt)],
              ["Queue waiting", running(v.checkedInAt, v.dockedAt)],
              ["Unloading complete", when(v.unloadEndedAt)],
              ["Unloading time", running(v.unloadStartedAt, v.unloadEndedAt)],
              ["Dock released", when(v.dockReleasedAt)],
              ["Dock occupancy", running(v.dockedAt, v.dockReleasedAt)],
              ["Gate out", when(v.departedAt)],
              ["Turnaround", running(v.gateInAt, v.departedAt)],
            ]}
          />
        </Section>
      </div>

      <Section title="Timeline">
        <ol className="space-y-2 border-l pl-4">
          {trail.map((e) => (
            <li key={e.id} className="relative text-sm">
              <span className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-primary" aria-hidden />
              <span className="font-medium">{words(e.action)}</span>
              {e.toState && <span className="text-muted-foreground"> → {state(e.toState)}</span>}
              <span className="block text-xs text-muted-foreground">
                {when(e.occurredAt)} · {e.user.name} ({e.role ?? "role not recorded"}){e.detail ? ` · ${e.detail}` : ""}
                {e.reason ? ` · Reason: ${e.reason}` : ""}
              </span>
            </li>
          ))}
        </ol>
      </Section>

      <Section title={`Pallets (${v.pallets.length})`}>
        <Grid
          head={["Receiving ID", "Licence plate", "Unloaded", "Received qty", "Inspection"]}
          empty="Nothing unloaded yet."
          rows={v.pallets.map((p) => [
            <CodeLink key="c" href={`/inbound/pallet/${p.code}`}>{p.code}</CodeLink>,
            p.lpnCode ?? "Not yet",
            when(p.unloadedAt),
            p.receivedQty ?? "Not received",
            <Word key="q">{p.qcStatus === "PENDING" ? "Pending" : p.qcStatus === "IN_PROGRESS" ? "In progress" : QC_OUTCOMES[p.qcStatus as keyof typeof QC_OUTCOMES]}</Word>,
          ])}
        />
      </Section>
    </div>
  );
}
