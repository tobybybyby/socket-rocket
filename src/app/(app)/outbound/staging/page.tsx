import Link from "next/link";
import { ActionForm, ScanField } from "@/components/inbound/forms";
import { Grid, hhmm, when } from "@/components/inbound/parts";
import { ExceptionList } from "@/components/outbound/exception-list";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, Section } from "@/components/page-parts";
import { words } from "@/domain/labels";
import { appNow, getDb } from "@/server/db";
import { suggestPosition } from "@/server/outbound/dispatch";
import { stagingBoard } from "@/server/outbound/views";

export const metadata = { title: "Staging board" };

const TONE: Record<string, string> = {
  Empty: "bg-card text-muted-foreground",
  Reserved: "bg-muted",
  "Awaiting stock": "border-dashed bg-tone-warning/40",
  "Partially consolidated": "bg-tone-warning text-tone-warning-fg",
  Ready: "bg-tone-success text-tone-success-fg",
  Loading: "bg-primary/15 text-primary",
  Blocked: "bg-tone-danger text-tone-danger-fg",
};

export default async function Staging(props: PageProps<"/outbound/staging">) {
  const { position } = (await props.searchParams) as { position?: string };
  const db = await getDb();
  const now = await appNow();
  const [lanes, checked, exceptions] = await Promise.all([
    stagingBoard(db, now),
    db.handlingUnit.findMany({ where: { status: "CHECKED" }, include: { order: { include: { shipment: true, customer: true } } }, orderBy: { id: "asc" }, take: 60 }),
    db.opsException.findMany({ where: { kind: { in: ["WRONG_STAGING_SCAN", "OVERSIZE_ORDER"] } }, orderBy: [{ resolvedAt: "asc" }, { id: "desc" }], take: 15 }),
  ]);
  const selected = lanes.flatMap((l) => l.positions).find((p) => p.code === position);
  const next = checked.find((u) => u.order?.shipment);
  const suggestion = next ? await suggestPosition(db, next.code) : null;
  const occupied = lanes.reduce((n, l) => n + l.occupied, 0);

  return (
    <>
      <ModuleHeader module="outbound" current="/outbound/staging" title="Staging board" description={`8 lanes × 4 positions = 32. ${occupied} occupied. A lane belongs to a vehicle trip until the vehicle leaves.`} />
      {occupied >= 28 && <p role="alert" className="rounded-md bg-tone-danger px-3 py-2 text-sm text-tone-danger-fg">Staging is nearly full: {occupied} of 32 positions.</p>}
      <ul className="flex flex-wrap gap-1.5 text-[11px]" aria-label="Legend">
        {Object.entries(TONE).map(([state, cls]) => <li key={state} className={`rounded border px-1.5 py-0.5 ${cls}`}>{state}</li>)}
      </ul>

      <section className="panel overflow-x-auto p-3" aria-label="Top view of the staging lanes">
        <div className="grid min-w-[900px] grid-cols-8 gap-2">
          {lanes.map((lane) => (
            <div key={lane.lane} className="space-y-1.5">
              <div className="min-h-24 rounded border p-1.5 text-[11px]">
                <p className="text-sm font-semibold">L{lane.lane}</p>
                {lane.shipment ? (
                  <>
                    <Link href={`/outbound/loading?shipment=${lane.shipment.shipmentNo}`} className="block truncate text-primary underline">{lane.shipment.plateNo}</Link>
                    <p>{lane.shipment.routeCode} · {lane.shipment.waveCode?.slice(0, 2)} · {hhmm(lane.shipment.plannedDepartureAt)}</p>
                    <p>{lane.occupied}/4 · {Math.round(lane.weightKg)} kg</p>
                    <p>{lane.ready}/{lane.shipment.orders.length} orders ready</p>
                    {now > lane.shipment.plannedDepartureAt && <p className="font-semibold text-tone-danger-fg">Overdue</p>}
                  </>
                ) : (
                  <p className="text-muted-foreground">No vehicle</p>
                )}
              </div>
              {lane.positions.map((p) => (
                <Link key={p.code} href={`/outbound/staging?position=${p.code}`} scroll={false}
                  className={`block h-16 rounded border-2 p-1 text-[11px] leading-tight ${TONE[p.state]} ${p.code === position ? "ring-2 ring-foreground" : ""}`}>
                  <span className="block font-semibold">L{String(lane.lane).padStart(2, "0")}-P{p.code.slice(-1).padStart(2, "0")}</span>
                  <span className="block truncate">{p.unit ? p.unit.code : p.state}</span>
                  {p.unit && <span className="block">{p.orders.length} ord · {Math.round(p.weightKg)} kg</span>}
                </Link>
              ))}
            </div>
          ))}
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">Dock side: O1 · O2 · O3 · <Link href="/map" className="text-primary underline">show on the warehouse map</Link></p>
      </section>

      {selected && (
        <Section title={`Position ${selected.code}`} description={selected.state}>
          {selected.unit ? (
            <Facts
              items={[
                ["Handling unit", selected.unit.code],
                ["Orders", <span key="o">{selected.orders.map((o) => <CodeLink key={o.orderNo} href={`/orders/${o.orderNo}`}>{`${o.orderNo} (${o.customer}, stop ${o.drop}) `}</CodeLink>)}</span>],
                ["Cartons / kits / coils", `${selected.cartons} / ${selected.kits} / ${selected.coils}`],
                ["Weight", `${Math.round(selected.weightKg)} kg`],
                ["Products", selected.products.join(", ")],
                ["Staged", when(selected.stagedAt)],
                ["QC", "Passed before staging"],
                ["Overdue", selected.overdue ? "Yes, past the departure time" : "No"],
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Nothing stands here.</p>
          )}
        </Section>
      )}

      <Section title={`Ready to stage (${checked.length})`} description="Scan the handling unit, then the position. A wrong lane or an occupied position is refused and recorded.">
        {next && (
          <ActionForm key={next.code} op="o.stage" label="Confirm staging" size="lg" className="mb-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <ScanField name="unit" label="Scan handling unit" expected={next.code} />
            <ScanField name="position" label="Scan position" expected={suggestion} />
          </ActionForm>
        )}
        <Grid
          head={["Unit", "Type", "Order", "Customer", "Vehicle", "Lane"]}
          empty="Nothing is waiting to be staged."
          rows={checked.slice(0, 25).map((u) => [u.code, words(u.kind), u.order!.orderNo, u.order!.customer.name, u.order!.shipment?.shipmentNo ?? "Plan the trips first", u.order!.shipment?.lane ? `L${u.order!.shipment.lane}` : "–"])}
        />
      </Section>

      <Section title="Staging exceptions">
        <ExceptionList rows={exceptions} />
      </Section>
    </>
  );
}
