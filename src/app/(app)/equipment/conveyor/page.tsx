import type { Metadata } from "next";
import Link from "next/link";
import { num, Tag } from "@/components/control/parts";
import { ActionForm } from "@/components/inbound/forms";
import { Grid, Stat, Stats, when } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, Section } from "@/components/page-parts";
import { WCS_LABEL } from "@/domain/control";
import { CONVEYOR_M_PER_MIN, PICK_RATE } from "@/domain/outbound";
import { can } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { CONVEYOR_LABEL, CONVEYOR_STATES, type ConveyorState } from "@/server/control/equipment";
import { awaitingRefill, setting } from "@/server/outbound/core";

export const metadata: Metadata = { title: "Conveyor Control" };

const RUNS = 32; // metres along the faces and nine racks (design estimate)
const zoneOf = (code: string) => (code.startsWith("PF") ? 0 : code.startsWith("CF") ? Number(code.slice(2, 4)) : null);

export default async function Conveyor({ searchParams }: PageProps<"/equipment/conveyor">) {
  const selected = String((await searchParams).carton ?? "");
  const user = await requireUser();
  const db = await getDb();
  const [open, stored, picked, packing, faults] = await Promise.all([
    db.allocation.findMany({
      where: { status: "OPEN", method: { in: ["UNIT", "CARTON"] }, line: { outboundOrder: { releasedAt: { not: null } } } },
      include: { sku: true, location: true, lpn: true, line: { include: { outboundOrder: { include: { customer: true, wave: true } } } } },
      orderBy: { id: "asc" },
    }),
    setting(db, "conveyorState"),
    db.allocation.findMany({
      where: { status: "PICKED", method: { in: ["UNIT", "CARTON"] }, line: { outboundOrder: { stage: { notIn: ["DELIVERED", "CLOSED", "CANCELLED"] } } } },
      include: { location: true, line: { select: { outboundOrderId: true } } },
    }),
    db.handlingUnit.findMany({ where: { kind: "CARTON", status: { in: ["PICKED", "PACKING", "CHECKING"] } }, take: 200 }),
    db.opsException.findMany({ where: { entity: "CONV-01" }, orderBy: { id: "desc" }, take: 8 }),
  ]);
  const state = (stored ?? "RUNNING") as ConveyorState;
  const down = state === "FAULT" || state === "MANUAL";
  const stopped = down || state === "PAUSED";

  // One customer carton per order, at the zone of its next open pick.
  const cartons = [...new Set(open.map((a) => a.line!.outboundOrder.id))].map((id) => {
    const lines = open.filter((a) => a.line!.outboundOrder.id === id);
    const next = lines.find((a) => !awaitingRefill(a) && !a.paused) ?? lines[0];
    const order = next.line!.outboundOrder;
    const done = picked.filter((p) => p.line!.outboundOrderId === id);
    return {
      order, next, zone: zoneOf(next.location.code), waiting: lines.every((a) => awaitingRefill(a) || a.paused),
      zonesDone: new Set(done.map((p) => zoneOf(p.location.code))).size, doneLines: done.length, left: lines.length,
    };
  });
  const chosen = cartons.find((c) => c.order.orderNo === selected);
  const moving = cartons.filter((c) => !c.waiting && c.zone !== null);
  const control = can(user.role, "equipment.manage") || can(user.role, "outbound.supervise");

  return (
    <div className="space-y-4">
      <ModuleHeader module="equipment" current="/equipment/conveyor" title="Conveyor Control" description={`${WCS_LABEL}. The conveyor runs forward only, from the pallet faces to the packing diversion.`}>
        <Tag tone={down ? "danger" : state === "RUNNING" ? "success" : "warning"}>{CONVEYOR_LABEL[state]}</Tag>
      </ModuleHeader>
      <Stats>
        <Stat label="Speed" value={stopped ? 0 : CONVEYOR_M_PER_MIN} unit="m/min" note={`About ${Math.round((RUNS / CONVEYOR_M_PER_MIN) * 60)} s of travel (estimate)`} />
        <Stat label="Cartons in progress" value={moving.length} />
        <Stat label="Waiting" value={cartons.length - moving.length} note="Stock not refilled or task paused" tone={cartons.length - moving.length ? "warning" : "neutral"} />
        <Stat label="Lines picked" value={picked.length} note="On open orders" />
        <Stat label="At packing" value={packing.length} unit="cartons" />
        <Stat label="Blocked" value={stopped ? moving.length : 0} tone={stopped && moving.length ? "danger" : "success"} />
        <Stat label="Stoppages recorded" value={faults.length} />
        <Stat label="Remaining lines" value={open.length} note={`About ${num(open.length / PICK_RATE.UNIT, 1)} picker hours`} />
      </Stats>

      {down && (
        <div role="alert" className="rounded-md border-2 border-destructive bg-tone-danger p-3 text-sm text-tone-danger-fg">
          <p className="font-semibold">Conveyor unavailable. Cartons stay where they are; their contents are kept.</p>
          <p>Fallback: pick by cart, 6 to 8 cartons, one customer each, scanning location and product. {cartons.length} orders and {open.length} lines are affected. At the design rate of {PICK_RATE.UNIT} lines per picker hour, and allowing a fifth slower by cart, the remaining work is about {num((open.length / PICK_RATE.UNIT) * 1.2, 1)} picker hours.</p>
          <Link href="/picking/workstation" className="underline">Open cart picking</Link>
        </div>
      )}

      {control && (
        <div className="flex flex-wrap gap-2">
          {CONVEYOR_STATES.filter((s) => s !== state).map((s) => <ActionForm key={s} op="c.conveyor" data={{ state: s }} label={CONVEYOR_LABEL[s]} variant={s === "RUNNING" ? "default" : "outline"} />)}
        </div>
      )}

      <Section title="Line layout" description="Flow is left to right. Select a carton for its details.">
        <div className="overflow-x-auto">
          <div className="min-w-[900px]">
            <div className="flex items-end gap-1 text-center text-[11px]">
              <span className="w-14 shrink-0 rounded border bg-muted p-1 font-semibold">Entry →</span>
              {Array.from({ length: 10 }, (_, z) => {
                const here = cartons.filter((c) => c.zone === z);
                return (
                  <div key={z} className="min-w-0 flex-1">
                    <div className="flex min-h-24 flex-col-reverse items-center gap-0.5">
                      {here.slice(0, 4).map((c) => (
                        <Link key={c.order.orderNo} href={`/equipment/conveyor?carton=${c.order.orderNo}`} title={`${c.order.customer.name}, ${c.order.orderNo}`} className={`w-full truncate rounded border-2 px-0.5 py-0.5 ${c.order.orderNo === selected ? "border-primary bg-primary/20" : c.waiting ? "border-tone-warning-fg bg-tone-warning" : stopped ? "border-tone-danger-fg bg-tone-danger" : "border-foreground/50 bg-card"}`}>
                          {c.order.orderNo.slice(-5)}{c.waiting ? " ⏸" : ""}
                        </Link>
                      ))}
                      {here.length > 4 && <span>+{here.length - 4} more</span>}
                    </div>
                    <div className={`mt-1 rounded border p-1 ${z === 0 ? "bg-tone-info" : ""}`}>
                      <span className="block font-semibold">{z === 0 ? "7 pallet faces" : `Rack CF${String(z).padStart(2, "0")}`}</span>
                      <span className="text-muted-foreground">{here.length} carton(s)</span>
                    </div>
                  </div>
                );
              })}
              <span className="w-16 shrink-0 rounded border border-dashed p-1">Stop and divert</span>
              <span className="w-20 shrink-0 rounded border bg-muted p-1 font-semibold">Packing<br />{packing.length} queued</span>
            </div>
            <div className={`mt-1 h-2 rounded ${stopped ? "bg-destructive" : "animate-pulse bg-primary/50"}`} role="img" aria-label={stopped ? "Line stopped" : "Line moving"} />
          </div>
        </div>
      </Section>

      {chosen && (
        <Section title={`Carton for ${chosen.order.customer.name}`}>
          <Facts
            items={[
              ["Order", <CodeLink key="o" href={`/orders/${chosen.order.orderNo}`}>{chosen.order.orderNo}</CodeLink>], ["Wave", chosen.order.wave?.code ?? "–"], ["Zones picked", chosen.zonesDone],
              ["Lines done", chosen.doneLines], ["Lines remaining", chosen.left], ["Current task", `PT-${chosen.next.id}: ${chosen.next.sku.code} × ${chosen.next.quantity} at ${chosen.next.location.code}`], ["Destination", "Packing"],
              ["Waiting reason", chosen.waiting ? (awaitingRefill(chosen.next) ? "Stock is still in reserve" : "Task paused") : stopped ? CONVEYOR_LABEL[state] : "Not waiting"],
            ]}
          />
        </Section>
      )}
      <Section title="Recorded stoppages">
        <Grid head={["Detected", "Detail", "Resolved"]} empty="No conveyor fault has been recorded." rows={faults.map((f) => [<CodeLink key="f" href={`/exceptions?id=${f.id}`}>{when(f.openedAt)}</CodeLink>, f.detail, f.resolvedAt ? when(f.resolvedAt) : "Open"])} />
      </Section>
    </div>
  );
}
