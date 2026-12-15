import type { Metadata } from "next";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { VisitActions, visitWord } from "@/components/inbound/visit";
import { Grid, hhmm, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, PageHeader, Section } from "@/components/page-parts";
import { refNo } from "@/domain/inbound";
import { DAY_MS, dayStart } from "@/domain/period";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { onSite, visits } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Vehicle register" };

export default async function VehicleRegister({ searchParams }: PageProps<"/yard/vehicles">) {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const q = String((await searchParams).q ?? "").trim().toUpperCase();
  const today = dayStart(now.getTime());
  const [all, appointments] = await Promise.all([
    visits(db),
    db.dockAppointment.findMany({
      where: { status: "BOOKED", startsAt: { gte: new Date(today - DAY_MS), lt: new Date(today + 2 * DAY_MS) }, visits: { none: {} } },
      include: { inboundOrder: { include: { supplier: true } } },
      orderBy: { startsAt: "asc" },
    }),
  ]);
  const match = (...fields: (string | null | undefined)[]) => !q || fields.some((f) => f?.toUpperCase().includes(q));
  const expected = appointments.filter((a) => match(a.inboundOrder?.asnNo, a.inboundOrder?.vehiclePlate, a.inboundOrder?.supplier.name, refNo("APT", a.id)));
  const present = all.filter((v) => onSite(v) && match(v.plateNo, v.inboundOrder?.asnNo, v.inboundOrder?.supplier.name, v.driverRef));
  const gate = can(user.role, "yard.manage");

  return (
    <div className="space-y-4">
      <PageHeader title="Vehicle register · Gate 2" description="Delivery check-in. Gate 1 is for employees and Gate 3 for dispatch vehicles.">
        {gate && (
          <ActionDialog op="arrival" label="Record arrival" title="Record an arrival at Gate 2" description="Without a booked ASN the vehicle is held as unverified." variant="default" size="lg">
            <label className="grid gap-1 text-sm">
              Vehicle registration
              <input name="plate" required autoCapitalize="characters" className="field h-11 w-full font-mono text-base" />
            </label>
            <label className="grid gap-1 text-sm">
              ASN (scan or type; leave empty if unknown)
              <input name="asnNo" autoCapitalize="characters" className="field h-11 w-full font-mono text-base" />
            </label>
            <label className="grid gap-1 text-sm">
              Driver reference
              <input name="driverRef" className="field w-full" />
            </label>
            <label className="grid gap-1 text-sm">
              Notes
              <input name="notes" className="field w-full" />
            </label>
          </ActionDialog>
        )}
      </PageHeader>
      <SubNav module="yard" current="/yard/vehicles" />

      <form className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-sm sm:max-w-md">
          Search appointment, ASN, registration or supplier
          <input name="q" defaultValue={q} autoFocus={false} className="field h-11 w-full text-base" />
        </label>
        <button type="submit" className="h-11 rounded-md border bg-card px-4 text-sm font-medium">
          Search
        </button>
      </form>

      <Section title={`On site (${present.length})`}>
        <Grid
          head={["Vehicle", "Status", "ASN and supplier", "Gate in", "Checked in", "Dock", "Seal", "Next step"]}
          empty="No matching vehicle on site."
          rows={present.map((v) => [
            <CodeLink key="v" href={`/yard/visit/${v.id}`}>{v.plateNo}</CodeLink>,
            <Word key="s">{visitWord(v)}</Word>,
            v.inboundOrder ? `${v.inboundOrder.asnNo} · ${v.inboundOrder.supplier.name}` : "No ASN",
            when(v.gateInAt),
            hhmm(v.checkedInAt),
            v.dockCode ?? "–",
            v.sealNo ?? "–",
            <VisitActions key="a" v={v} role={user.role} />,
          ])}
        />
      </Section>

      <Section title="Expected" description="Booked appointments with no arrival yet, from yesterday to tomorrow.">
        <Grid
          head={["Appointment", "Slot", "Dock", "ASN", "Supplier", "Expected vehicle", "Arrival"]}
          empty="No matching appointment."
          rows={expected.map((a) => [
            refNo("APT", a.id),
            when(a.startsAt),
            a.dockCode,
            a.inboundOrder ? <CodeLink key="c" href={`/inbound/asn/${a.inboundOrder.asnNo}`}>{a.inboundOrder.asnNo}</CodeLink> : "–",
            a.inboundOrder?.supplier.name ?? "–",
            a.inboundOrder?.vehiclePlate ?? "Not given",
            gate && a.inboundOrder ? (
              <ActionForm key="f" op="arrival" data={{ asnNo: a.inboundOrder.asnNo }} label="Arrived">
                <label className="sr-only" htmlFor={`p${a.id}`}>
                  Registration
                </label>
                <input id={`p${a.id}`} name="plate" required defaultValue={a.inboundOrder.vehiclePlate ?? ""} placeholder="Registration" className="field h-7 w-32" />
              </ActionForm>
            ) : (
              "–"
            ),
          ])}
        />
      </Section>
    </div>
  );
}
