import type { Metadata } from "next";
import { DockCard, VisitActions, visitWord } from "@/components/inbound/visit";
import { Grid, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, PageHeader, Section } from "@/components/page-parts";
import { duration, minutesBetween, refNo } from "@/domain/inbound";
import { appNow, getDb } from "@/server/db";
import { dockBoard, suggestedDock, visits, waitingQueue } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Live dock board" };

export default async function DockBoardPage() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const [board, all] = await Promise.all([dockBoard(db, now), visits(db)]);
  const queue = waitingQueue(all);
  const free = board.some((d) => d.operational && !d.visit);

  return (
    <div className="space-y-4">
      <PageHeader title="Live dock board" description="Progress moves only when a pallet is recorded, never with the clock alone." />
      <SubNav module="yard" current="/yard/board" />

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {[...board].sort((a, b) => Number(b.operational) - Number(a.operational)).map((d) => (
          <DockCard key={d.code} dock={d} role={user.role} now={now} />
        ))}
      </div>

      <Section title="Waiting queue" description="Ordered by priority, then time of check-in. A supervisor may change priority with a reason.">
        <Grid
          head={["#", "Vehicle", "Appointment", "Supplier", "Arrived", "Waiting", "Dock type", "Priority", "Suggested", "Delay reason", "Actions"]}
          empty="No vehicle is waiting."
          rows={queue.map((v, i) => {
            const dock = suggestedDock(v, board);
            return [
              i + 1,
              <span key="v" className="grid justify-items-start gap-1">
                <CodeLink href={`/yard/visit/${v.id}`}>{v.plateNo}</CodeLink>
                <Word>{visitWord(v)}</Word>
              </span>,
              v.appointment ? refNo("APT", v.appointment.id) : "None",
              v.inboundOrder?.supplier.name ?? "Unknown",
              when(v.gateInAt),
              duration(minutesBetween(v.checkedInAt ?? v.gateInAt, now)),
              "Inbound",
              <span key="p" title={v.priorityReason ?? undefined}>
                {v.priority}
                {v.priorityReason ? " *" : ""}
              </span>,
              dock ?? "None free",
              v.delayReason ?? (v.status === "UNVERIFIED" ? "Needs authorisation" : v.status === "ARRIVED" ? "Check-in not confirmed" : free ? "Awaiting dock assignment" : "Both inbound docks busy"),
              <VisitActions key="a" v={v} role={user.role} dock={dock} />,
            ];
          })}
        />
      </Section>
    </div>
  );
}
