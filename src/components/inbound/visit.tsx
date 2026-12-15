/** Actions on a vehicle and the dock card. Only what is valid now, for this role, is offered. */
import Link from "next/link";
import { ProgressBar } from "@/components/page-parts";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { hhmm, Truck, Word, when } from "@/components/inbound/parts";
import { duration, INBOUND_DOCKS, minutesBetween, refNo, VISIT_STATUS, type VisitStatus } from "@/domain/inbound";
import { can, type RoleCode } from "@/domain/rbac";
import { expectedCompletion, expectedPallets, unloadedPallets, type DockView, type Visit } from "@/server/inbound/views";

export const visitWord = (v: { status: string }) => VISIT_STATUS[v.status as VisitStatus] ?? v.status;

export function Reason({ name = "reason", label = "Reason", required = true }: { name?: string; label?: string; required?: boolean }) {
  return (
    <label className="grid gap-1 text-sm">
      {label}
      <input name={name} required={required} minLength={required ? 5 : undefined} maxLength={200} className="field w-full" />
    </label>
  );
}

export function VisitActions({ v, role, dock }: { v: Visit; role: RoleCode; dock?: string | null }) {
  const data = { id: v.id };
  const yard = can(role, "yard.manage");
  const receive = can(role, "inventory.receive");
  const supervise = can(role, "inbound.supervise");
  const s = v.status as VisitStatus;
  const allOff = unloadedPallets(v) >= expectedPallets(v);
  const notReceived = v.pallets.filter((p) => !p.receivedAt).length;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {s === "UNVERIFIED" && supervise && (
        <ActionDialog op="authorise" data={data} label="Authorise" title={`Authorise ${v.plateNo}`} description="The vehicle joins the normal check-in once matched to an expected ASN." variant="default">
          <label className="grid gap-1 text-sm">
            ASN number
            <input name="asnNo" required defaultValue={v.inboundOrder?.asnNo} className="field w-full" />
          </label>
          <Reason />
        </ActionDialog>
      )}
      {s === "ARRIVED" && yard && (
        <ActionDialog op="checkIn" data={data} label="Confirm check-in" title={`Check in ${v.plateNo}`} variant="default">
          <label className="grid gap-1 text-sm">
            Seal reference
            <input name="sealNo" required className="field w-full" />
          </label>
          <label className="grid gap-1 text-sm">
            Driver reference
            <input name="driverRef" defaultValue={v.driverRef ?? ""} className="field w-full" />
          </label>
          <label className="grid gap-1 text-sm">
            Inspection notes
            <input name="notes" defaultValue={v.notes ?? ""} className="field w-full" />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="supplierVerified" required className="mt-1 size-4" />
            <span>Supplier matches the ASN: {v.inboundOrder?.supplier.name}</span>
          </label>
        </ActionDialog>
      )}
      {["UNVERIFIED", "ARRIVED", "WAITING"].includes(s) && supervise && (
        <ActionDialog op="reject" data={data} label="Turn away" submit="Turn away vehicle">
          <Reason />
        </ActionDialog>
      )}
      {s === "WAITING" && yard && (
        <ActionForm op="assignDock" data={data} label="Assign dock">
          <label className="sr-only" htmlFor={`dock-${v.id}`}>
            Dock
          </label>
          <select id={`dock-${v.id}`} name="dockCode" defaultValue={dock ?? "I1"} className="field h-7">
            {INBOUND_DOCKS.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </ActionForm>
      )}
      {["ARRIVED", "WAITING"].includes(s) && supervise && (
        <ActionDialog op="priority" data={data} label="Priority" title={`Queue priority for ${v.plateNo}`} description="1 is served first. The change and its reason are audited." submit="Save priority">
          <label className="grid gap-1 text-sm">
            Priority (1–99)
            <input type="number" name="priority" min={1} max={99} required defaultValue={v.priority} className="field w-full" />
          </label>
          <Reason />
        </ActionDialog>
      )}
      {s === "DOCK_ASSIGNED" && (receive || yard) && <ActionForm op="confirmDocking" data={data} label="Confirm docking" />}
      {s === "DOCKED" && receive && <ActionForm op="startUnload" data={data} label="Start unloading" />}
      {s === "UNLOADING" && receive && (
        <>
          {!v.pausedAt && !allOff && <ActionForm op="unloadPallet" data={data} label="Record unloaded pallet" />}
          {v.pausedAt ? (
            <ActionForm op="pauseUnload" data={data} label="Resume" />
          ) : (
            <ActionDialog op="pauseUnload" data={data} label="Pause" title="Pause unloading" submit="Pause operation">
              <Reason />
            </ActionDialog>
          )}
          {allOff && !v.pausedAt && (
            <ActionDialog op="unloadPallet" data={data} label="Extra pallet" title="Record an excess pallet" description="Use only when the vehicle carries more than the ASN lists." submit="Record extra pallet">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="extra" required className="size-4" /> This pallet is not on the ASN
              </label>
            </ActionDialog>
          )}
          {allOff ? (
            <ActionForm op="completeUnload" data={data} label="Complete unloading" />
          ) : (
            <ActionDialog op="completeUnload" data={data} label="Complete short" title="Complete with pallets missing" submit="Record short delivery">
              <Reason label="Reason for the short delivery" />
            </ActionDialog>
          )}
        </>
      )}
      {s === "DOCUMENTATION" && receive && (notReceived ? (
        <Link href="/inbound/receiving" className="text-sm text-primary underline">
          {notReceived} pallet(s) to receive
        </Link>
      ) : (
        <ActionForm op="documents" data={data} label="Complete documentation" />
      ))}
      {s === "DOCUMENTED" && !v.dockReleasedAt && (receive || yard) && <ActionForm op="releaseDock" data={data} label="Release dock" />}
      {s === "DOCUMENTED" && yard && <ActionForm op="gateOut" data={data} label="Gate out" />}
      {!["GATE_OUT", "REJECTED"].includes(s) && (receive || yard || supervise) && (
        <ActionDialog op="report" data={data} label="Report exception" submit="Record exception">
          <Reason label="What happened" />
        </ActionDialog>
      )}
    </div>
  );
}

export function DockCard({ dock, role, now }: { dock: DockView; role: RoleCode; now: Date }) {
  const v = dock.visit;
  const bad = dock.status === "Delayed" || dock.status === "Blocked";
  const expected = v ? expectedPallets(v) : 0;
  const unloaded = v ? unloadedPallets(v) : 0;
  const crew = v?.crew?.split(",").length;
  return (
    <article className={`panel flex min-w-0 flex-col gap-2 p-3 ${bad ? "border-tone-danger-fg" : ""} ${dock.operational ? "" : "bg-muted/40"}`} aria-label={`Dock ${dock.code}`}>
      <header className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold">
          {dock.code} <span className="text-xs font-normal text-muted-foreground">{dock.purpose}</span>
        </h3>
        <Word>{dock.status}</Word>
      </header>
      {dock.delay && <p className="rounded bg-tone-danger px-2 py-1 text-xs font-medium text-tone-danger-fg">{dock.delay}</p>}
      {!dock.operational && <p className="text-xs text-muted-foreground">{dock.code === "I3" ? "Returns and spare door. Returns processing is not yet available." : "Dispatch is not yet available in the system."}</p>}
      {dock.operational && !v && (
        <p className="text-xs text-muted-foreground">
          {dock.appointment ? `Next: ${hhmm(dock.appointment.startsAt)} ${dock.appointment.asnNo ?? refNo("APT", dock.appointment.id)} · ${dock.appointment.supplier ?? "supplier not named"}` : "No more appointments today."}
        </p>
      )}
      {v && (
        <>
          <div className="flex items-center justify-between gap-2">
            <Truck filled={expected ? 1 - unloaded / expected : 1} />
            <div className="min-w-0 text-right">
              <Link href={`/yard/visit/${v.id}`} className="block truncate text-sm font-semibold text-primary hover:underline">
                {v.plateNo}
              </Link>
              <span className="block truncate text-xs text-muted-foreground" title={v.inboundOrder?.supplier.name}>
                {v.inboundOrder?.asnNo} · {v.inboundOrder?.supplier.name}
              </span>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            {[
              ["Planned", when(v.appointment?.startsAt)],
              ["Arrived", when(v.gateInAt)],
              ["Docked", when(v.dockedAt)],
              ["At dock", v.dockedAt ? duration(minutesBetween(v.dockedAt, now)) : "–"],
              ["Expected end", when(expectedCompletion(v))],
              ["Crew", crew ? `${crew} + ${v.equipmentCode}` : "Not started"],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="truncate font-medium" title={value}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <div>
            <p className="mb-1 flex justify-between text-xs">
              <span>
                <b className="tabular-nums">{unloaded}</b> of {expected} pallets unloaded
              </span>
              <span className="text-muted-foreground">{Math.max(0, expected - unloaded)} remaining</span>
            </p>
            <ProgressBar value={unloaded} max={Math.max(expected, 1)} label={`Dock ${dock.code} unloading`} />
          </div>
          <VisitActions v={v} role={role} />
        </>
      )}
    </article>
  );
}
