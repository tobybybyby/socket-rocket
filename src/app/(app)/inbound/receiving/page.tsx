import type { Metadata } from "next";
import Link from "next/link";
import { ActionDialog, ActionForm, ScanField } from "@/components/inbound/forms";
import { Reason } from "@/components/inbound/visit";
import { Stat, Stats, SubNav, when, Word } from "@/components/inbound/parts";
import { Empty, Facts, PageHeader, ProgressBar, Section } from "@/components/page-parts";
import { Dialog } from "@/components/ui/overlay";
import { duration, INBOUND, minutesBetween, QC_OUTCOMES, TASK_STATE } from "@/domain/inbound";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { inboundPallets, onSite, visits } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Receiving" };

const TONE: Record<string, string> = {
  Empty: "border-dashed bg-muted/40 text-muted-foreground",
  Reserved: "border-primary bg-tone-info",
  "Awaiting QC": "border-tone-warning-fg bg-tone-warning",
  "QC in progress": "border-primary bg-tone-info",
  Passed: "border-tone-success-fg bg-tone-success",
  "Awaiting put-away": "border-tone-success-fg bg-tone-success",
  Held: "border-tone-danger-fg bg-tone-danger",
  Blocked: "border-tone-danger-fg bg-muted",
};

export default async function Receiving() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const [spots, pallets, tasks, all] = await Promise.all([
    db.location.findMany({ where: { type: "INBOUND_STAGING" }, include: { balances: { include: { sku: true, lot: true, lpn: true } } } }),
    inboundPallets(db),
    db.task.findMany({ where: { type: "PUTAWAY", status: { notIn: ["DONE", "CANCELLED"] } }, include: { assignee: true } }),
    visits(db),
  ]);
  const receive = can(user.role, "inventory.receive");

  const cells = Array.from({ length: 7 }, (_, lane) =>
    [1, 2, 3].map((pos) => {
      const code = `IN-S${lane + 1}-${pos}`;
      const spot = spots.find((s) => s.code === code)!;
      const stock = spot.balances[0];
      const pallet = pallets.find((p) => p.stagingCode === code && (!p.receivedAt || p.lpnCode === stock?.lpn?.code));
      const task = tasks.find((t) => t.lpnCode && t.lpnCode === stock?.lpn?.code);
      const status = spot.blocked
        ? "Blocked"
        : stock
          ? stock.status === "HOLD"
            ? "Held"
            : stock.status === "AWAITING_INSPECTION"
              ? pallet?.qcStatus === "IN_PROGRESS" ? "QC in progress" : "Awaiting QC"
              : task && task.status !== "OPEN" ? "Awaiting put-away" : "Passed"
          : pallet ? "Reserved" : "Empty";
      const sku = stock?.sku ?? pallet?.line.sku;
      const since = pallet?.unloadedAt ?? stock?.lot.receivedAt ?? null;
      return { code, spot, stock, pallet, task, status, sku, since: status === "Empty" || status === "Blocked" ? null : since };
    }),
  );
  const flat = cells.flat();
  const occupied = flat.filter((c) => c.status !== "Empty" && c.status !== "Blocked").length;
  const available = flat.filter((c) => c.status === "Empty").length;
  const oldest = flat.reduce<number | null>((max, c) => Math.max(max ?? 0, minutesBetween(c.since, now) ?? 0), null);
  const incoming = all.filter((v) => onSite(v) && v.inboundOrder).reduce((n, v) => n + Math.max(0, v.inboundOrder!.lines.reduce((s, l) => s + l.expectedPallets, 0) - v.pallets.filter((p) => !p.parentId).length), 0);
  const toReceive = pallets.filter((p) => !p.receivedAt).reverse();
  const splittable = pallets.filter((p) => p.receivedAt && p.qcStatus === "PENDING" && (p.receivedQty ?? 0) > 1).reverse();

  return (
    <div className="space-y-4">
      <PageHeader title="Receiving" description="Confirm each unloaded pallet against the ASN. It becomes stock awaiting inspection, not yet available." />
      <SubNav module="inbound" current="/inbound/receiving" />
      <Stats>
        <Stat label="Staging occupied" value={`${occupied} of ${spots.length}`} note={`${Math.round((occupied / spots.length) * 100)}% utilisation`} tone={occupied >= spots.length - 2 ? "danger" : occupied > spots.length * 0.7 ? "warning" : "neutral"} />
        <Stat label="Free positions" value={available} tone={available === 0 ? "danger" : "neutral"} />
        <Stat label="Oldest waiting" value={duration(oldest || null)} tone={(oldest ?? 0) > 240 ? "warning" : "neutral"} />
        <Stat label="Still on vehicles on site" value={incoming} unit="pallets" note={incoming > available ? "More than the free positions" : "Fits in free positions"} tone={incoming > available ? "warning" : "neutral"} />
      </Stats>

      <Section title="Staging board" description={`Seven lanes of three positions, seen from above. ${INBOUND.stagingPositions} pallets is the capacity; unloading stops when it is full. Select a position for detail.`}>
        <ProgressBar value={occupied} max={spots.length} label="Staging utilisation" limit={85} />
        <div className="mt-3 grid grid-cols-7 gap-1.5 overflow-x-auto" style={{ gridTemplateColumns: "repeat(7, minmax(5.25rem, 1fr))" }}>
          {cells.map((lane, i) => (
            <div key={i} className="grid content-start gap-1.5">
              <p className="text-center text-xs font-medium text-muted-foreground">Lane {i + 1}</p>
              {lane.map((c) => (
                <Dialog
                  key={c.code}
                  side="right"
                  title={`Staging ${c.code}`}
                  trigger={
                    <button type="button" className={`min-h-20 rounded-md border p-1.5 text-left text-[11px] leading-tight ${TONE[c.status]}`} aria-label={`${c.code}: ${c.status}`}>
                      <span className="block font-semibold">{c.code}</span>
                      <span className="block">{c.status}</span>
                      {c.sku && <span className="block truncate">{c.sku.code}</span>}
                      {c.since && <span className="block opacity-70">{duration(minutesBetween(c.since, now))}</span>}
                    </button>
                  }
                >
                  <Facts
                    columns={2}
                    items={[
                      ["Status", <Word key="s">{c.status === "QC in progress" ? "In progress" : c.status}</Word>],
                      ["Licence plate / ID", c.stock?.lpn?.code ?? c.pallet?.code ?? "–"],
                      ["SKU", c.sku?.code ?? "–"],
                      ["Supplier", c.pallet?.line.inboundOrder.supplier.name ?? "–"],
                      ["ASN", c.pallet?.line.inboundOrder.asnNo ?? "–"],
                      ["Lot", c.stock?.lot.lotNo ?? c.pallet?.line.lotNo ?? "–"],
                      ["Quantity", c.stock ? `${c.stock.quantity} ${c.sku!.baseUom}` : c.pallet ? `${c.pallet.plannedQty} expected` : "–"],
                      ["Weight", c.sku && (c.stock || c.pallet) ? `${Math.round((c.stock?.quantity ?? c.pallet!.plannedQty) * c.sku.unitWeightKg)} kg` : "–"],
                      ["Arrived", when(c.since)],
                      ["Time in staging", duration(minutesBetween(c.since, now))],
                      ["Quality", c.pallet?.qcStatus ? (c.pallet.qcStatus === "PENDING" ? "Pending" : c.pallet.qcStatus === "IN_PROGRESS" ? "In progress" : QC_OUTCOMES[c.pallet.qcStatus as keyof typeof QC_OUTCOMES]) : c.stock ? "Recorded before inspection tracking" : "–"],
                      ["Operator", c.task?.assignee?.name ?? "–"],
                      ["Next action", c.status === "Reserved" ? "Confirm receiving" : c.status === "Awaiting QC" ? "Start inspection" : c.status === "QC in progress" ? "Finish inspection" : c.task ? `Put-away: ${TASK_STATE[c.task.status as keyof typeof TASK_STATE]}` : c.status === "Blocked" ? c.spot.blockReason ?? "Unblock" : c.stock ? "Create put-away task" : "Free for the next pallet"],
                    ]}
                  />
                  <div className="mt-4 flex flex-wrap gap-3 text-sm">
                    {c.pallet && <Link className="text-primary underline" href={`/inbound/pallet/${c.pallet.code}`}>Pallet record</Link>}
                    {c.task && <Link className="text-primary underline" href={`/inbound/task/${c.task.id}`}>Put-away task</Link>}
                    {c.status === "Awaiting QC" && <Link className="text-primary underline" href="/inbound/quality">Inspection queue</Link>}
                    {c.stock && !c.task && c.stock.status === "AWAITING_PUTAWAY" && can(user.role, "inventory.putaway") && <ActionForm op="createTask" data={{ lpn: c.stock.lpn!.code }} label="Create put-away task" />}
                  </div>
                </Dialog>
              ))}
            </div>
          ))}
        </div>
      </Section>

      <Section title={`To receive (${toReceive.length})`} description="Scan the product label, confirm the lot and count.">
        {toReceive.length === 0 ? (
          <Empty>Every unloaded pallet has been received.</Empty>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
            {toReceive.slice(0, 12).map((p) => (
              <div key={p.id} className="rounded-lg border p-3">
                <p className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
                  <span>
                    {p.code} · {p.stagingCode}
                  </span>
                  <Link href={`/inbound/asn/${p.line.inboundOrder.asnNo}`} className="text-primary hover:underline">{p.line.inboundOrder.asnNo}</Link>
                </p>
                <p className="mb-2 text-xs text-muted-foreground">
                  Expected {p.plannedQty} {p.line.sku.baseUom} of {p.line.sku.code} · {p.line.sku.name}
                </p>
                {receive ? (
                  <ActionForm op="receive" data={{ id: p.id }} label="Confirm receipt" size="lg" className="grid gap-2">
                    <ScanField label="Product barcode or SKU" name="sku" expected={p.line.sku.code} />
                    <div className="grid grid-cols-3 gap-2">
                      <label className="grid gap-1 text-sm">
                        Lot
                        <input name="lotNo" required defaultValue={p.line.lotNo ?? ""} className="field h-11 min-w-0" />
                      </label>
                      <label className="grid gap-1 text-sm">
                        Quantity
                        <input type="number" name="quantity" min={1} required defaultValue={p.plannedQty} className="field h-11 min-w-0" />
                      </label>
                      <label className="grid gap-1 text-sm">
                        Staging
                        <input name="stagingCode" defaultValue={p.stagingCode ?? ""} className="field h-11 min-w-0" />
                      </label>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="packagingOk" required className="size-5" /> Packaging checked from outside
                    </label>
                  </ActionForm>
                ) : (
                  <p className="text-xs text-muted-foreground">Your role can view but not receive.</p>
                )}
              </div>
            ))}
          </div>
        )}
        {toReceive.length > 12 && <p className="mt-2 text-xs text-muted-foreground">{toReceive.length - 12} more follow as these are confirmed.</p>}
      </Section>

      {receive && splittable.length > 0 && (
        <Section title="Repalletise" description="For mixed, damaged, over-height or unstable pallets. The new pallet keeps a link to the one it came from.">
          <div className="flex flex-wrap gap-2">
            {splittable.slice(0, 12).map((p) => (
              <ActionDialog key={p.id} op="repalletise" data={{ id: p.id }} label={`Split ${p.lpnCode} (${p.receivedQty} ${p.line.sku.code})`} title={`Repalletise ${p.code}`} submit="Split pallet">
                <label className="grid gap-1 text-sm">
                  Quantity to move onto a new pallet
                  <input type="number" name="quantity" min={1} max={p.receivedQty! - 1} required className="field" />
                </label>
                <Reason label="Reason" />
              </ActionDialog>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}
