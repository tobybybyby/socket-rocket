import Link from "next/link";
import { ActionDialog, ActionForm, ScanField } from "@/components/inbound/forms";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { Empty, Section } from "@/components/page-parts";
import { CONVEYOR_M_PER_MIN, DEFECT_ORIGINS, METHODS, type Method } from "@/domain/outbound";
import { appNow, getDb } from "@/server/db";
import { awaitingRefill, setting } from "@/server/outbound/core";

export const metadata = { title: "Pick-to-light workstation" };

const RUNS = 32; // metres of conveyor along the faces and nine racks (design estimate)

export default async function Workstation(props: PageProps<"/picking/workstation">) {
  const { task } = (await props.searchParams) as { task?: string };
  const db = await getDb();
  const now = await appNow();
  const [open, state, fault] = await Promise.all([
    db.allocation.findMany({
      where: { status: "OPEN", line: { outboundOrder: { releasedAt: { not: null } } }, method: { not: "PALLET" } },
      include: { sku: true, location: true, lpn: true, line: { include: { outboundOrder: { include: { customer: true, wave: true, units: true } } } } },
      orderBy: [{ line: { outboundOrder: { orderNo: "asc" } } }, { id: "asc" }],
    }),
    setting(db, "conveyorState"),
    db.opsException.findFirst({ where: { kind: "CONVEYOR_FAULT", resolvedAt: null } }),
  ]);
  const down = state === "FAULT";
  const ready = open.filter((a) => !awaitingRefill(a) && !a.paused);
  const current = open.find((a) => a.id === Number(task)) ?? ready.find((a) => a.method === "UNIT") ?? ready[0] ?? null;
  const order = current?.line?.outboundOrder;
  const mine = open.filter((a) => a.line?.outboundOrder.id === order?.id);
  const done = order ? await db.allocation.count({ where: { status: "PICKED", line: { outboundOrderId: order.id } } }) : 0;
  const carton = order?.units.find((u) => u.kind === "CARTON" && u.status === "PICKING")?.code ?? "New carton";
  const next = mine.find((a) => a.id !== current?.id && !awaitingRefill(a));

  // One carton per order on the line, placed at the rack of its next pick.
  const zoneOf = (code: string) => (code.startsWith("PF") ? 0 : code.startsWith("CF") ? Number(code.slice(2, 4)) : null);
  const cartons = [...new Map(ready.filter((a) => a.method === "UNIT" || a.method === "CARTON").map((a) => [a.line!.outboundOrder.orderNo, a])).values()];
  const waiting = new Set(open.filter(awaitingRefill).map((a) => a.line!.outboundOrder.orderNo)).size;
  const perZone = Array.from({ length: 10 }, (_, z) => cartons.filter((c) => zoneOf(c.location.code) === z));

  return (
    <>
      <ModuleHeader module="picking" current="/picking/workstation" title="Pick-to-light and pick-and-pass" description="Lights, conveyor and scanner signals are simulated; no equipment is connected.">
        <ActionForm op="o.conveyor" data={{ state: down ? "RUNNING" : "FAULT" }} label={down ? "Restart conveyor" : "Simulate conveyor fault"} variant={down ? "default" : "outline"} size="lg" />
      </ModuleHeader>

      {down && (
        <div role="alert" className="rounded-md border-2 border-destructive bg-tone-danger p-3 text-sm text-tone-danger-fg">
          <p className="font-semibold">Conveyor stopped since {fault ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }).format(fault.openedAt) : "–"} ({fault ? Math.max(0, Math.round((now.getTime() - fault.openedAt.getTime()) / 60_000)) : 0} min). Cart picking is active.</p>
          <p>Take a cart with 6 to 8 cartons, one customer in each. Scan location and product for every line, then push the cart to packing. {cartons.length} cartons are waiting.</p>
          <ol className="mt-2 flex flex-wrap gap-1.5">
            {cartons.slice(0, 8).map((c, i) => (
              <li key={c.id}>
                <Link href={`/picking/workstation?task=${c.id}`} className="block rounded border bg-card px-2 py-1 text-foreground">
                  <span className="block text-xs font-semibold">Slot {i + 1} · {c.line!.outboundOrder.customer.name}</span>
                  <span className="block text-xs">{c.line!.outboundOrder.orderNo}</span>
                </Link>
              </li>
            ))}
          </ol>
        </div>
      )}

      <Section title="Conveyor" description={`${CONVEYOR_M_PER_MIN} m/min, about ${Math.round((RUNS / CONVEYOR_M_PER_MIN) * 60)} s from the pallet faces to the diversion. State: ${down ? "stopped" : "running"}. ${cartons.length} active cartons, ${waiting} waiting for stock.`}>
        <div className="min-w-[640px]">
          <div className="grid grid-cols-10 gap-1">
            {perZone.map((list, z) => (
              <div key={z} className={`rounded border p-1 text-center text-[11px] ${current && zoneOf(current.location.code) === z ? "border-primary bg-primary/10" : ""}`}>
                <span className="block font-semibold">{z === 0 ? "Faces" : `CF${String(z).padStart(2, "0")}`}</span>
                <span className="flex min-h-10 flex-wrap items-center justify-center gap-0.5">
                  {list.slice(0, 6).map((c) => (
                    <span key={c.id} title={`${c.line!.outboundOrder.orderNo} ${c.sku.code}`} className="inline-block size-4 rounded-sm border-2 border-foreground/60 bg-tone-warning" />
                  ))}
                  {list.length > 6 && <span>+{list.length - 6}</span>}
                </span>
                <span className="block text-muted-foreground">{list.length ? `${list.length} waiting` : "clear"}</span>
              </div>
            ))}
          </div>
          <div className={`mt-1 h-2 rounded ${down ? "bg-destructive" : "animate-pulse bg-primary/50"}`} aria-hidden />
        </div>
      </Section>

      {!current || !order ? (
        <Empty>No pick is ready. Release a wave, or finish the refills that picking is waiting for.</Empty>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
          <section className="panel space-y-4 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <p>
                <span className="font-semibold">{order.customer.name}</span> · <Link href={`/orders/${order.orderNo}`} className="text-primary underline">{order.orderNo}</Link> · {order.wave?.code} · carton <span className="font-mono">{carton}</span>
              </p>
              <p className="tabular-nums">{done} of {done + mine.length} lines</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border-2 border-primary bg-primary/10 p-3 text-center">
                <p className="text-xs">Zone {current.method === "CARTON" ? "A" : current.method === "COIL" ? "C" : "B"} · {METHODS[current.method as Method]}</p>
                <p className="font-mono text-3xl font-semibold">{current.location.code}</p>
              </div>
              <div className="rounded-lg border p-3 text-center">
                <p className="text-xs">{current.sku.name}</p>
                <p className="font-mono text-2xl font-semibold">{current.sku.code}</p>
              </div>
              <div className="rounded-lg border p-3 text-center">
                <p className="text-xs">Pick</p>
                <p className="text-5xl font-semibold tabular-nums">{current.quantity}</p>
                <p className="text-xs">{current.sku.baseUom}{current.pickedQty ? `, ${current.pickedQty} confirmed` : ""}</p>
              </div>
            </div>
            {awaitingRefill(current) && <p className="rounded-md bg-tone-warning px-3 py-2 text-sm text-tone-warning-fg">This stock is still in reserve. Finish the refill first.</p>}

            <ActionForm key={`${current.id}-${current.quantity}`} op="o.pick" data={{ id: current.id }} label="Confirm pick" size="lg" className="grid gap-3 sm:grid-cols-[1fr_1fr_8rem_auto] sm:items-end">
              <ScanField name="scanLocation" label="Scan location" expected={current.location.code} />
              <ScanField name="scanSku" label="Scan product" expected={current.sku.code} />
              <Field label="Confirm quantity">
                <input type="number" name="quantity" min={1} max={current.quantity} defaultValue={current.quantity} required className="field h-11 text-base" />
              </Field>
            </ActionForm>

            <div className="flex flex-wrap gap-2 border-t pt-3">
              <ActionDialog op="o.shortage" data={{ id: current.id }} label="Report shortage" size="lg">
                <Field label="Quantity found at the location"><input type="number" name="found" min={0} required className="field" /></Field>
              </ActionDialog>
              <ActionDialog op="o.damage" data={{ id: current.id }} label="Report damage" size="lg">
                <Field label="What is damaged"><input name="note" required className="field" /></Field>
              </ActionDialog>
              <ActionForm op="o.emergency" data={{ skuId: current.skuId }} label="Request replenishment" variant="outline" size="lg" />
              <ActionForm op="o.pausePick" data={{ id: current.id, paused: current.paused ? "0" : "1" }} label={current.paused ? "Resume task" : "Pause task"} variant="outline" size="lg" />
              <ActionDialog op="o.supervisor" data={{ id: current.id }} label="Request supervisor" size="lg">
                <Field label="Note"><input name="note" required className="field" /></Field>
              </ActionDialog>
              <ActionDialog op="o.quarantinePick" data={{ id: current.id }} label="Quarantine damaged stock" size="lg" description="For a supervisor or quality inspector.">
                <Field label="Damaged quantity"><input type="number" name="quantity" min={1} max={current.quantity} required className="field" /></Field>
                <Field label="Where the damage arose">
                  <select name="origin" className="field" defaultValue={DEFECT_ORIGINS.at(-1)}>
                    {DEFECT_ORIGINS.map((o) => <option key={o}>{o}</option>)}
                  </select>
                </Field>
              </ActionDialog>
            </div>
            <p className="text-sm text-muted-foreground">
              Next: {next ? `${next.location.code}, ${next.sku.code} × ${next.quantity}` : "divert the carton to packing"}
            </p>
          </section>

          <section className="panel p-4" aria-label="Lit lane">
            <h2 className="mb-2 text-sm font-semibold">Light display</h2>
            {current.location.code.startsWith("CF") ? (
              <div className="space-y-1.5">
                <p className="text-xs">Rack {current.location.code.slice(0, 4)}</p>
                {[3, 2, 1].map((level) => (
                  <div key={level} className="flex gap-1">
                    {[1, 2, 3, 4, 5, 6].map((n) => {
                      const lit = current.location.code.endsWith(`L${level}-N${n}`);
                      return (
                        <span key={n} className={`flex h-10 flex-1 items-center justify-center rounded border text-sm ${lit ? "animate-pulse border-primary bg-primary font-semibold text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                          {lit ? current.quantity : n}
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm">{current.location.code.startsWith("PF") ? "Pallet face light on." : "Cage or reserve pick: handheld scanner, no light."}</p>
            )}
            <p className="mt-3 text-xs">
              <Link href={`/picking/line?bay=${zoneOf(current.location.code) || 1}&lane=${current.location.code}`} className="text-primary underline">Show on the picking line</Link>
            </p>
          </section>
        </div>
      )}
    </>
  );
}
