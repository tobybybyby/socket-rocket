import type { Metadata } from "next";
import Link from "next/link";
import { I3Status } from "@/components/control/summaries";
import { DockCard, visitWord } from "@/components/inbound/visit";
import { Grid, hhmm, Stat, Stats, SubNav, Word } from "@/components/inbound/parts";
import { CodeLink, PageHeader, Section } from "@/components/page-parts";
import { duration, INBOUND, minutesBetween } from "@/domain/inbound";
import { appNow, getDb } from "@/server/db";
import { waitingQueue, yardMeasures } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Yard overview" };

export default async function YardOverview() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const m = await yardMeasures(db, now);
  const queue = waitingQueue(m.all);
  const exceptions = await db.opsException.findMany({ where: { resolvedAt: null, href: { startsWith: "/yard" } }, orderBy: { openedAt: "desc" } });

  return (
    <div className="space-y-4">
      <PageHeader title="Yard & Dock control centre" description="Vehicles from Gate 2 to gate out. Docks I1 and I2 receive supplier goods; I3 takes customer returns." />
      <SubNav module="yard" current="/yard" />
      <Stats>
        <Stat label="Expected today" value={m.expectedToday} unit="vehicles" note={`${m.arrivedToday} arrived`} href="/yard/calendar" />
        <Stat label="Vehicles on site" value={m.onSite} href="/yard/vehicles" />
        <Stat label="Waiting" value={m.waiting} note="for a dock or check-in" href="/yard/board" tone={m.waiting > 2 ? "warning" : "neutral"} />
        <Stat label="Active inbound docks" value={`${m.activeDocks} of 2`} href="/yard/board" tone="info" />
        <Stat label="Average waiting time" value={duration(m.waitTime.value && Math.round(m.waitTime.value))} note={`Check-in to docking · ${m.waitTime.n} visits`} href="/yard/history" tone={(m.waitTime.value ?? 0) > INBOUND.waitingLimitMinutes ? "warning" : "neutral"} />
        <Stat label="Average turnaround" value={duration(m.turnaround.value && Math.round(m.turnaround.value))} note={`Gate in to gate out · ${m.turnaround.n} visits`} href="/yard/history" />
        <Stat label="Delayed appointments" value={m.delayed} note={`More than ${INBOUND.lateMinutes} min late today`} href="/yard/calendar" tone={m.delayed ? "danger" : "success"} />
      </Stats>

      <I3Status db={db} />

      <Section title="Dock board" description="In the order the doors stand along the dock wall: dispatch on the left, receiving on the right." actions={<CodeLink href="/yard/board">Open live board</CodeLink>}>
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {m.board.filter((d) => d.operational).map((d) => (
            <DockCard key={d.code} dock={d} role={user.role} now={now} />
          ))}
          <div className="grid gap-2 sm:grid-cols-2 md:col-span-2 2xl:col-span-1 2xl:grid-cols-1">
            {m.board.filter((d) => !d.operational).map((d) => (
              <div key={d.code} className="flex items-center justify-between gap-2 rounded-lg border border-dashed bg-muted/50 px-3 py-2 text-sm">
                <span>
                  <b>{d.code}</b> <span className="text-muted-foreground">{d.purpose}</span>
                </span>
                <Word>{d.status}</Word>
              </div>
            ))}
          </div>
        </div>
      </Section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Waiting queue">
          <Grid
            head={["#", "Vehicle", "Supplier", "Waiting", "Status"]}
            empty="No vehicle is waiting."
            rows={queue.map((v, i) => [
              i + 1,
              <CodeLink key="v" href={`/yard/visit/${v.id}`}>{v.plateNo}</CodeLink>,
              v.returnId ? "Customer return" : (v.inboundOrder?.supplier.name ?? "Unknown"),
              duration(minutesBetween(v.checkedInAt ?? v.gateInAt, now)),
              <Word key="s">{visitWord(v)}</Word>,
            ])}
          />
        </Section>
        <Section title="Yard exceptions">
          <Grid
            head={["Since", "Where", "What happened"]}
            empty="No open yard exceptions."
            rows={exceptions.map((e) => [hhmm(e.openedAt), <Link key="l" href={e.href} className="font-medium text-primary hover:underline">{e.entity}</Link>, e.detail])}
          />
        </Section>
      </div>
    </div>
  );
}
