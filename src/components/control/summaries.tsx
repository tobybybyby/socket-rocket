/** Compact returns, control and equipment summaries shown on the tower, map, yard and journey screens. */
import { inFleet } from "@/config/fleet";
import Link from "next/link";
import { num, Tag } from "@/components/control/parts";
import { Grid, when } from "@/components/inbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { COUNT_OPEN, RETURN_DONE, UNAVAILABLE } from "@/domain/control";
import type { PrismaClient } from "@/generated/prisma/client";
import { holdNo } from "@/server/control/quarantine";
import { rtvArea } from "@/server/control/rtv";
import { setting } from "@/server/outbound/core";
import { quarantineBoard, stageName } from "@/server/control/views";

async function figures(db: PrismaClient, now: Date) {
  const [returns, board, area, counts, adjustments, equipment, conveyor, exceptions, i3, blocked, lights] = await Promise.all([
    db.returnOrder.findMany({ where: { stage: { notIn: RETURN_DONE } }, select: { id: true, rmaNo: true, stage: true } }),
    quarantineBoard(db, now),
    rtvArea(db, now),
    db.cycleCount.findMany({ where: { stage: { in: COUNT_OPEN } }, include: { lines: { select: { locationCode: true, result: true } } } }),
    db.inventoryAdjustment.count({ where: { status: "PENDING_APPROVAL" } }),
    db.equipment.findMany({ where: inFleet, orderBy: { code: "asc" } }),
    setting(db, "conveyorState"),
    db.opsException.findMany({ where: { resolvedAt: null }, select: { severity: true, ownerId: true, dueAt: true } }),
    db.vehicleVisit.findFirst({ where: { returnId: { not: null }, departedAt: null, dockCode: "DOCK-I3" } }),
    db.location.findMany({ where: { blocked: true }, select: { code: true }, take: 12 }),
    db.wcsCommand.count({ where: { deviceCode: "PTL-01", status: { in: ["FAILED", "TIMED_OUT"] } } }),
  ]);
  return {
    returns, board, area, counts, adjustments, equipment, conveyor: conveyor ?? "RUNNING", exceptions, i3, blocked, lights,
    down: equipment.filter((e) => UNAVAILABLE.includes(e.status)),
    counting: [...new Set(counts.flatMap((c) => c.lines.map((l) => l.locationCode)))],
  };
}

function Card({ title, href, rows }: { title: string; href: string; rows: [string, string | number, boolean?][] }) {
  return (
    <Link href={href} className="panel block p-3 text-sm hover:bg-muted/50">
      <h3 className="mb-1 font-semibold">{title}</h3>
      <dl className="grid gap-0.5">
        {rows.map(([label, value, alert]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={`tabular-nums ${alert ? "font-semibold text-tone-danger-fg" : ""}`}>{alert ? "⚠ " : ""}{value}</dd>
          </div>
        ))}
      </dl>
    </Link>
  );
}

export async function TowerSummaries({ db, now }: { db: PrismaClient; now: Date }) {
  const f = await figures(db, now);
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Card title="Quality and returns" href="/returns" rows={[["Open returns", f.returns.length], ["Holds open", f.board.rows.length], ["Holds over target", f.board.overdue, f.board.overdue > 0], ["Vendor-return area", `${num(f.area.utilisationPct, 1)}%`, f.area.utilisationPct >= f.area.warnPct]]} />
      <Card title="Inventory control" href="/control" rows={[["Open counts", f.counts.length], ["Locations under count", f.counting.length], ["Variances to explain", f.counts.filter((c) => c.stage === "SUBMITTED").length, f.counts.some((c) => c.stage === "SUBMITTED")], ["Adjustments to approve", f.adjustments]]} />
      <Card title="Equipment (simulated)" href="/equipment" rows={[["Units", f.equipment.length], ["Unavailable", f.down.length, f.down.length > 0], ["Conveyor", f.conveyor.toLowerCase(), f.conveyor === "FAULT"], ["Light faults", f.lights, f.lights > 0]]} />
      <Card title="Exceptions" href="/exceptions" rows={[["Active", f.exceptions.length], ["Critical", f.exceptions.filter((e) => e.severity === "critical").length, f.exceptions.some((e) => e.severity === "critical")], ["Unassigned", f.exceptions.filter((e) => !e.ownerId).length], ["Past due", f.exceptions.filter((e) => e.dueAt && e.dueAt < now).length]]} />
    </div>
  );
}

export async function MapOverlay({ db, now }: { db: PrismaClient; now: Date }) {
  const f = await figures(db, now);
  const zones = [...new Set(f.equipment.map((e) => e.zone ?? "Zone not set"))];
  return (
    <Section title="Returns, control and equipment overlay" description="State by area of the plan. Equipment is shown in its working zone; nothing is tracked.">
      <div className="grid gap-3 md:grid-cols-3">
        <Card title="Dock I3, returns" href="/returns/receiving" rows={[["Vehicle", f.i3?.plateNo ?? "none"], ["Returns expected or in hand", f.returns.length]]} />
        <Card title="Quarantine, beside I3" href="/returns/quarantine" rows={[["Positions used", `${f.board.occupied} of ${f.board.positions}`, f.board.occupied > f.board.positions], ["Over target", f.board.overdue, f.board.overdue > 0]]} />
        <Card title="Vendor-return annex, left wing" href="/returns/rtv" rows={[["Area used", `${num(f.area.utilisationPct, 1)}%`, f.area.utilisationPct >= f.area.warnPct], ["Free", `${num(f.area.freeM2, 1)} m²`]]} />
        <Card title="Conveyor" href="/equipment/conveyor" rows={[["State", f.conveyor.toLowerCase(), f.conveyor === "FAULT"]]} />
        <Card title="Pick-to-light" href="/equipment/ptl" rows={[["Faults", f.lights, f.lights > 0]]} />
        <div className="panel p-3 text-sm">
          <h3 className="mb-1 font-semibold">Locations under count or blocked</h3>
          <p>Counting: {f.counting.length ? f.counting.slice(0, 10).map((c) => <CodeLink key={c} href={`/locations/${c}`}>{c} </CodeLink>) : "none"}</p>
          <p>Blocked: {f.blocked.length ? f.blocked.map((b) => <CodeLink key={b.code} href={`/locations/${b.code}`}>{b.code} </CodeLink>) : "none"}</p>
        </div>
      </div>
      <h3 className="mt-3 mb-1 text-sm font-semibold">Equipment by zone</h3>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {zones.map((zone) => (
          <li key={zone} className="panel p-2 text-xs">
            <p className="font-semibold">{zone}</p>
            <p className="flex flex-wrap gap-1">
              {f.equipment.filter((e) => (e.zone ?? "Zone not set") === zone).map((e) => (
                <Link key={e.id} href={`/equipment?device=${e.code}`} className={`rounded border px-1 ${UNAVAILABLE.includes(e.status) ? "border-tone-danger-fg bg-tone-danger text-tone-danger-fg" : ""}`}>
                  {e.code}{UNAVAILABLE.includes(e.status) ? " (out)" : ""}
                </Link>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export async function I3Status({ db }: { db: PrismaClient }) {
  const [visits, next] = await Promise.all([
    db.vehicleVisit.findMany({ where: { returnId: { not: null }, departedAt: null } }),
    db.dockAppointment.findFirst({ where: { dockCode: "DOCK-I3", status: "BOOKED" }, orderBy: { startsAt: "asc" } }),
  ]);
  const docked = visits.find((v) => v.dockCode === "DOCK-I3");
  return (
    <p className="panel flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
      <span className="font-semibold">Dock I3, returns</span>
      <Tag tone={docked ? "info" : "success"}>{docked ? `Occupied: ${docked.plateNo}` : "Free"}</Tag>
      <span>{visits.filter((v) => !v.dockCode).length} return vehicle(s) waiting</span>
      <span className="text-muted-foreground">{next ? `Next booking ${when(next.startsAt)}` : "No booking"}</span>
      <CodeLink href="/returns/receiving">Returns receiving</CodeLink>
    </p>
  );
}

/** Returns, holds, vendor returns, counts and adjustments that touched the followed goods. */
export async function JourneyCases({ db, lpns, skuCode }: { db: PrismaClient; lpns: string[]; skuCode?: string }) {
  if (!lpns.length && !skuCode) return null;
  const holds = await db.qualityHold.findMany({ where: lpns.length ? { lpnCode: { in: lpns } } : { skuCode }, orderBy: { id: "asc" }, take: 40 });
  const lineIds = holds.flatMap((h) => (h.returnLineId ? [h.returnLineId] : []));
  const [lines, items, adjustments] = await Promise.all([
    db.returnLine.findMany({ where: { id: { in: lineIds } }, include: { returnOrder: true } }),
    db.rtvItem.findMany({ where: { OR: [{ lpnCode: { in: lpns } }, { holdId: { in: holds.map((h) => h.id) } }] } }),
    db.inventoryAdjustment.findMany({ where: { lpnCode: { in: lpns } }, orderBy: { id: "asc" } }),
  ]);
  const [collections, claims] = await Promise.all([
    db.rtvCollection.findMany({ where: { id: { in: items.flatMap((i) => (i.collectionId ? [i.collectionId] : [])) } } }),
    db.supplierClaim.findMany({ where: { id: { in: items.flatMap((i) => (i.claimId ? [i.claimId] : [])) } } }),
  ]);
  const rows = [
    ...lines.map((l) => ({ at: l.returnOrder.createdAt, step: "Return", ref: l.returnOrder.rmaNo, href: `/returns/case/${l.returnOrder.rmaNo}`, detail: stageName(l.returnOrder.stage) })),
    ...holds.map((h) => ({ at: h.openedAt, step: "Hold and inspection", ref: holdNo(h.id), href: `/returns/quarantine?hold=${h.id}`, detail: `${h.quantity} × ${h.skuCode}: ${h.disposition ?? h.status.replaceAll("_", " ").toLowerCase()}` })),
    ...items.map((i) => ({ at: i.createdAt, step: "Vendor return", ref: i.code, href: "/returns/rtv", detail: i.status.replaceAll("_", " ").toLowerCase() })),
    ...collections.map((c) => ({ at: c.dispatchedAt ?? c.plannedAt, step: "Supplier collection", ref: c.code, href: "/returns/rtv", detail: c.status.toLowerCase() })),
    ...claims.map((c) => ({ at: c.closedAt ?? c.createdAt, step: "Supplier claim", ref: c.code, href: `/returns/rma/${c.code}`, detail: c.status.replaceAll("_", " ").toLowerCase() })),
    ...adjustments.map((a) => ({ at: a.postedAt ?? a.requestedAt, step: "Adjustment", ref: a.code, href: "/control/history", detail: `${a.previousQty} → ${a.newQty}` })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  if (!rows.length) return null;
  return (
    <Section title="Returns, quality and control records" description={lpns.length ? "Records for these licence plates." : "Records for this product."}>
      <Grid head={["When", "Step", "Record", "State"]} empty="" rows={rows.map((r) => [when(r.at), r.step, <CodeLink key="r" href={r.href}>{r.ref}</CodeLink>, r.detail])} />
    </Section>
  );
}
