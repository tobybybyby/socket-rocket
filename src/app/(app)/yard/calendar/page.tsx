import type { Metadata } from "next";
import Link from "next/link";
import { ActionDialog } from "@/components/inbound/forms";
import { Reason, visitWord } from "@/components/inbound/visit";
import { hhmm, localValue, SubNav, Word } from "@/components/inbound/parts";
import { PageHeader, Section } from "@/components/page-parts";
import { INBOUND, INBOUND_DOCKS, refNo } from "@/domain/inbound";
import { DAY_MS, dayStart, isoDay } from "@/domain/period";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Appointment calendar" };

const long = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", weekday: "short", day: "2-digit", month: "short" });

export default async function CalendarPage({ searchParams }: PageProps<"/yard/calendar">) {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const params = await searchParams;
  const week = params.view === "week";
  const requested = /^\d{4}-\d{2}-\d{2}$/.test(String(params.date)) ? Date.parse(`${params.date}T00:00:00+07:00`) : NaN;
  const anchor = Number.isNaN(requested) ? dayStart(now.getTime()) : requested;
  // Weeks run Monday to Saturday, the working days, with Sunday kept so nothing is hidden.
  const monday = anchor - ((new Date(anchor + 7 * 3_600_000).getUTCDay() + 6) % 7) * DAY_MS;
  const days = week ? Array.from({ length: 7 }, (_, i) => monday + i * DAY_MS) : [anchor];
  const [appointments, orders] = await Promise.all([
    db.dockAppointment.findMany({
      where: { startsAt: { gte: new Date(days[0]), lt: new Date(days.at(-1)! + DAY_MS) }, inboundOrderId: { not: null } },
      include: { inboundOrder: { include: { supplier: true, lines: { include: { sku: true } } } }, visits: true },
      orderBy: { startsAt: "asc" },
    }),
    db.inboundOrder.findMany({ where: { status: "EXPECTED" }, include: { supplier: true }, orderBy: { expectedAt: "asc" } }),
  ]);
  const manage = can(user.role, "yard.manage");
  const step = (week ? 7 : 1) * DAY_MS;
  const href = (date: number, view = week) => `/yard/calendar?date=${isoDay(date)}${view ? "&view=week" : ""}`;
  const tab = (on: boolean) => `rounded-md border px-3 py-1.5 text-sm ${on ? "border-primary bg-primary text-primary-foreground" : "bg-card"}`;

  const fields = (a?: (typeof appointments)[number]) => (
    <>
      <label className="grid gap-1 text-sm">
        Start (Vietnam time)
        <input type="datetime-local" name="startsAt" required defaultValue={localValue(a?.startsAt ?? new Date(anchor + 9 * 3_600_000))} className="field w-full" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1 text-sm">
          Dock
          <select name="dockCode" defaultValue={a?.dockCode ?? "I1"} className="field">
            {INBOUND_DOCKS.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Minutes
          <input type="number" name="minutes" min={30} max={480} step={15} required defaultValue={a ? (a.endsAt.getTime() - a.startsAt.getTime()) / 60_000 : INBOUND.slotMinutes} className="field" />
        </label>
      </div>
      <label className="grid gap-1 text-sm">
        ASN
        <select name="asnNo" defaultValue={a?.inboundOrder?.asnNo ?? ""} className="field w-full">
          <option value="">No ASN yet</option>
          {a?.inboundOrder && <option value={a.inboundOrder.asnNo}>{a.inboundOrder.asnNo}</option>}
          {orders.filter((o) => o.asnNo !== a?.inboundOrder?.asnNo).map((o) => (
            <option key={o.id} value={o.asnNo}>
              {o.asnNo} · {o.supplier.name}
            </option>
          ))}
        </select>
      </label>
      <Reason name="overrideReason" label={`Override reason (only outside ${INBOUND.window.from}–${INBOUND.window.to}; supervisor)`} required={false} />
    </>
  );

  return (
    <div className="space-y-4">
      <PageHeader title="Appointment calendar" description={`Slots of ${INBOUND.slotMinutes} minutes by default. No two bookings may overlap on one dock.`}>
        {manage && (
          <ActionDialog op="saveAppointment" label="New appointment" submit="Book appointment" variant="default" size="lg">
            {fields()}
          </ActionDialog>
        )}
      </PageHeader>
      <SubNav module="yard" current="/yard/calendar" />

      <div className="flex flex-wrap items-center gap-2">
        <Link href={href(anchor, false)} className={tab(!week)}>Day</Link>
        <Link href={href(anchor, true)} className={tab(week)}>Week</Link>
        <Link href={href(anchor - step)} className={tab(false)}>← Previous</Link>
        <Link href={href(dayStart(now.getTime()))} className={tab(false)}>Today</Link>
        <Link href={href(anchor + step)} className={tab(false)}>Next →</Link>
      </div>
      <p className="text-xs text-muted-foreground">
        Planning window {INBOUND.window.from}–{INBOUND.window.to} (inbound shift less the morning truck ban), at most one large supplier a day. Both are design assumptions from the warehouse documents, to be confirmed on site.
      </p>

      <div className={week ? "grid gap-3 md:grid-cols-3 2xl:grid-cols-7" : "grid gap-3 md:grid-cols-2"}>
        {(week ? days.map((d) => ({ d, dock: null as string | null })) : INBOUND_DOCKS.map((dock) => ({ d: anchor, dock: dock as string | null }))).map(({ d, dock }) => {
          const list = appointments.filter((a) => a.startsAt.getTime() >= d && a.startsAt.getTime() < d + DAY_MS && (!dock || a.dockCode === dock));
          return (
            <Section key={`${d}${dock}`} title={dock ? `Dock ${dock} · ${long.format(d)}` : long.format(d)}>
              {list.length === 0 && <p className="text-sm text-muted-foreground">No booking.</p>}
              <ul className="space-y-2">
                {list.map((a) => {
                  const asn = a.inboundOrder!;
                  const visit = a.visits.find((x) => x.status !== "REJECTED");
                  const families = [...new Set(asn.lines.map((l) => l.sku.family.replaceAll("_", " ").toLowerCase()))].join(", ");
                  return (
                    <li key={a.id} className={`rounded-md border border-l-4 p-2 text-xs ${a.status === "CANCELLED" ? "border-l-muted-foreground opacity-60" : "border-l-primary"}`}>
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <b className="text-sm">
                          {hhmm(a.startsAt)}–{hhmm(a.endsAt)}
                        </b>
                        <Word>{a.status === "CANCELLED" ? "Cancelled" : visit ? visitWord(visit) : "Booked"}</Word>
                      </div>
                      <p className="mt-1 font-medium">{asn.supplier.name}</p>
                      <p>
                        <Link href={`/inbound/asn/${asn.asnNo}`} className="text-primary hover:underline">{asn.asnNo}</Link> · {asn.poNo}
                      </p>
                      <p className="text-muted-foreground">
                        {dock ? "" : `Dock ${a.dockCode} · `}
                        {a.expectedPallets} pallets · {families}
                      </p>
                      <p className="text-muted-foreground">
                        {refNo("APT", a.id)} · vehicle {visit?.plateNo ?? asn.vehiclePlate ?? "not given"}
                      </p>
                      {manage && a.status === "BOOKED" && !visit && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          <ActionDialog op="saveAppointment" data={{ id: a.id }} label="Edit or reschedule" title={`Change ${refNo("APT", a.id)}`} submit="Save">
                            {fields(a)}
                          </ActionDialog>
                          <ActionDialog op="cancelAppointment" data={{ id: a.id }} label="Cancel booking" title={`Cancel ${refNo("APT", a.id)}?`} submit="Cancel booking">
                            <Reason />
                          </ActionDialog>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Section>
          );
        })}
      </div>
    </div>
  );
}
