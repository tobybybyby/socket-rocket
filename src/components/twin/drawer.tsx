"use client";

/** Details of whatever is selected, in the 2D plan or the 3D view. */
import { LocateFixed, Route, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ActionForm } from "@/components/inbound/forms";
import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import { accessUnverified, ACCESS_NOTE } from "@/domain/access";
import { zoneByCode , CONFIDENCE } from "@/domain/spatial";
import type { LayerKey, LocationState, TwinSnapshot } from "@/domain/twin";
import type { LocationDetail } from "@/server/twin/records";
import { Elevation } from "./elevation";
import type { Level, Selection } from "./types";
import { ask } from "./types";

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex justify-between gap-3 border-b py-1 text-sm last:border-0">
    <dt className="text-muted-foreground">{k}</dt>
    <dd className="text-right">{v ?? "Not recorded"}</dd>
  </div>
);
const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : null);
const n = (v: number) => v.toLocaleString("en-GB");

interface Props {
  selection: NonNullable<Selection>;
  snapshot: TwinSnapshot;
  stock: Map<string, LocationState>;
  layer: LayerKey;
  onSelect: (s: Selection) => void;
  onClose: () => void;
  onFollow: (q: string) => void;
  onLocate: (codes: string[]) => void;
  level: Level;
  onRackView: (face: string) => void;
  levelShown: number | null;
  onLevelShown: (n: number | null) => void;
  exploded: boolean;
  onExplode: (v: boolean) => void;
  replaying: boolean;
}

export function Drawer(props: Props) {
  const { selection, onClose } = props;
  const titles = { location: "Location", face: "Rack face", zone: "Zone", equipment: "Equipment", vehicle: "Vehicle", worker: "Employee", carton: "Carton", exception: "Exception", staged: "Staged load" };
  return (
    <aside aria-label="Details" className="flex h-full w-full flex-col overflow-hidden bg-card">
      <header className="flex items-center justify-between border-b px-3 py-2">
        <h2 className="text-sm font-semibold">{titles[selection.kind]}</h2>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close details"><X aria-hidden /></Button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <Body {...props} />
      </div>
    </aside>
  );
}

function Body(props: Props) {
  const { selection, snapshot, stock, onSelect } = props;
  switch (selection.kind) {
    case "location":
      return <LocationBody {...props} code={selection.id} />;
    case "face":
      return (
        <>
          <h3 className="text-lg font-semibold">{selection.id}</h3>
          <Elevation face={selection.id} stock={stock} layer={props.layer} selected={null} level={props.levelShown} onLevel={props.onLevelShown} onPick={(code) => onSelect({ kind: "location", id: code })} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => props.onRackView(selection.id)}>View rack in detail</Button>
            {props.level === "rack" && <Button size="sm" variant="outline" aria-pressed={props.exploded} onClick={() => props.onExplode(!props.exploded)}>{props.exploded ? "Close the levels up" : "Pull levels apart"}</Button>}
          </div>
        </>
      );
    case "zone": {
      const z = zoneByCode(selection.id)!;
      const load = snapshot.zones.find((x) => x.code === z.code);
      const exceptions = snapshot.exceptions.filter((e) => e.zone === z.code);
      const links: Record<string, [string, string]> = {
        PICK: ["/picking", "Open picking workstation"], CONVEYOR: ["/equipment", "Open equipment"], PACK: ["/packing", "Open packing"], KIT: ["/vas", "Open kitting and VAS"],
        OUTBOUND: ["/outbound/staging", "Open outbound staging"], INBOUND: ["/inbound/receiving", "Open receiving"], QUARANTINE: ["/returns/quarantine", "Open quarantine"],
        RETURNS: ["/returns", "Open returns"], WING: ["/returns/rtv", "Open vendor returns"], YARD: ["/yard", "Open yard"], RESERVE: ["/inventory", "Open inventory"],
      };
      return (
        <>
          <h3 className="text-lg font-semibold">{z.name}</h3>
          <dl>
            <Row k="Position in the model" v={CONFIDENCE[z.confidence].label} />
            <Row k="Open tasks" v={load?.openTasks ?? 0} />
            <Row k="Stock awaiting its next step" v={load?.waiting ?? 0} />
            <Row k="Oldest open task" v={load?.oldestMinutes != null ? `${load.oldestMinutes} min` : "None"} />
          </dl>
          {z.code === "WING" && <p className="text-xs text-muted-foreground">Which annex cell holds which documented area is not stated by any source. The assignment is provisional and editable in src/config/annex-cells.json.</p>}
          {exceptions.map((e) => <button key={e.id} type="button" className="block text-left text-sm text-tone-danger-fg underline" onClick={() => onSelect({ kind: "exception", id: e.id })}>{e.title}: {e.entity}</button>)}
          {links[z.code] && <Button size="sm" variant="outline" asChild><Link href={links[z.code][0]}>{links[z.code][1]}</Link></Button>}
        </>
      );
    }
    case "equipment": {
      const e = snapshot.equipment.find((x) => x.code === selection.id);
      if (!e) return <p className="text-sm">This equipment is no longer listed.</p>;
      return (
        <>
          <h3 className="text-lg font-semibold">{e.code} · {e.name}</h3>
          <dl>
            <Row k="Type" v={e.type} /><Row k="Status" v={e.status} /><Row k="Assigned to" v={e.assigned ?? "Nobody"} /><Row k="Current task" v={e.task ?? "None"} />
            <Row k="Battery" v={e.battery === null ? "Not monitored" : `${e.battery}%`} /><Row k="Zone" v={e.zone ? (zoneByCode(e.zone)?.name ?? e.zone) : "Outside the marked zones"} />
          </dl>
          <p className="text-xs text-muted-foreground">Position shown is its parking place in the model; no live tracking is connected.</p>
          <Link className="text-sm underline" href={`/equipment?device=${e.code}`}>Equipment record and history</Link>
        </>
      );
    }
    case "vehicle": {
      const v = snapshot.vehicles.find((x) => x.id === selection.id);
      if (!v) return <p className="text-sm">This vehicle has left.</p>;
      const minutes = v.dockedAt ? Math.max(0, Math.round((Date.parse(snapshot.clock) - Date.parse(v.dockedAt)) / 60_000)) : null;
      return (
        <>
          <h3 className="text-lg font-semibold">{v.plate}</h3>
          <dl>
            <Row k={v.direction === "outbound" ? "Carrier or route" : v.direction === "return" ? "Customer" : "Supplier"} v={v.party} />
            <Row k={v.direction === "outbound" ? "Shipment" : v.direction === "return" ? "Return authorisation" : "Delivery notice"} v={v.reference} />
            <Row k="Status" v={v.state} /><Row k="Dock" v={v.dock ?? "In the yard"} /><Row k="Arrived" v={time(v.arrivedAt)} /><Row k="At dock since" v={time(v.dockedAt)} />
            <Row k="Time at dock" v={minutes === null ? "Not docked" : `${minutes} min`} />
            <Row k={v.direction === "outbound" ? "Loads on board" : "Pallets unloaded"} v={`${v.done} of ${v.total}`} />
            <Row k="Still to move" v={v.total - v.done} />
            {v.loadingKg !== null && <Row k="Load weight" v={`${n(Math.round(v.loadingKg))} kg`} />}
          </dl>
          <Link className="text-sm underline" href={v.href}>Open the vehicle record</Link>
        </>
      );
    }
    case "worker": {
      const w = snapshot.workers[Number(selection.id)];
      if (!w) return <p className="text-sm">This task has finished.</p>;
      const minutes = w.since ? Math.max(0, Math.round((Date.parse(snapshot.clock) - Date.parse(w.since)) / 60_000)) : null;
      return (
        <>
          <h3 className="text-lg font-semibold">{w.label}</h3>
          <dl>
            <Row k="Employee" v={w.code} /><Row k="Role" v={w.role} /><Row k="Current task" v={w.task} />
            <Row k="Zone" v={zoneByCode(w.zone)?.name ?? w.zone} /><Row k={snapshot.mode === "demo" ? "Simulated location" : "Last confirmed location"} v={w.location ?? "None recorded"} />
            <Row k="Last update" v={time(w.updated)} /><Row k="Started" v={time(w.since)} /><Row k="Task duration" v={minutes === null ? "Not started" : `${minutes} min`} />
            <Row k="Handling unit" v={w.lpn ?? "None"} /><Row k="Equipment" v={w.equipment ?? "None"} /><Row k="Status" v={w.status} />
          </dl>
          <p className="text-xs text-muted-foreground">{snapshot.mode === "demo" ? "Simulated movement on a copy of the data." : "Position is the last location the task records confirm. People are not tracked."}</p>
        </>
      );
    }
    case "carton": {
      const c = snapshot.cartons.find((x) => x.code === selection.id);
      if (!c) return <p className="text-sm">This carton has been packed or has left the line.</p>;
      return (
        <>
          <h3 className="font-mono text-base font-semibold">{c.code}</h3>
          <dl>
            <Row k="Customer" v={c.customer} /><Row k="Order" v={c.order} /><Row k="Wave" v={c.wave ?? "None"} />
            <Row k="Pick zones still needed" v={c.zones.join(", ") || "None"} /><Row k="Completed picks" v={c.done} /><Row k="Remaining picks" v={c.total - c.done} />
            <Row k="Next station" v={c.status === "picking" ? (c.stops.find((s) => !s.done)?.code ?? "Packing") : "Packing"} /><Row k="Destination" v={c.destination} /><Row k="Status" v={c.status} />
          </dl>
          {c.stops.length > 0 && (
            <div>
              <progress className="w-full" max={c.total || 1} value={c.done} aria-label="Lines completed" />
              <ol className="text-xs" aria-label="Stations">
                {c.stops.map((s) => (
                  <li key={s.rack} className="flex justify-between"><span className="font-mono">{s.code}</span><span>{s.quantity} · {s.done ? "confirmed" : "waiting for confirmation"}</span></li>
                ))}
              </ol>
              <p className="text-xs text-muted-foreground">Racks not listed are passed without stopping.</p>
            </div>
          )}
          {!snapshot.conveyor.available && <p className="rounded-md bg-tone-danger p-2 text-sm text-tone-danger-fg">Conveyor unavailable: {snapshot.conveyor.note}. Carry this carton by hand to its station.</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => props.onFollow(c.order || c.code)}>Follow this order</Button>
            <Button size="sm" variant="outline" asChild><Link href="/picking">Open picking workstation</Link></Button>
          </div>
        </>
      );
    }
    case "exception": {
      const e = snapshot.exceptions.find((x) => x.id === selection.id);
      if (!e) return <p className="text-sm">This exception is closed.</p>;
      return (
        <>
          <h3 className="text-base font-semibold">{e.title}</h3>
          <dl>
            <Row k="Severity" v={e.severity} /><Row k="Concerns" v={e.entity} /><Row k="Zone" v={e.zone ? zoneByCode(e.zone)?.name : "Not placed"} /><Row k="Location" v={e.location ?? "Not at one location"} />
          </dl>
          <div className="flex gap-2">
            {e.location && <Button size="sm" variant="outline" onClick={() => onSelect({ kind: "location", id: e.location! })}>Show the location</Button>}
            <Button size="sm" asChild><Link href={e.href}>Open to resolve</Link></Button>
          </div>
        </>
      );
    }
    case "staged": {
      const s = snapshot.staged.find((x) => x.position === selection.id);
      if (!s) return <LocationBody {...props} code={selection.id} />;
      return (
        <>
          <h3 className="text-lg font-semibold">{s.position}</h3>
          <dl>
            <Row k="Handling unit" v={s.unit} /><Row k="Kind" v={s.kind.toLowerCase()} /><Row k="Shipment" v={s.shipment ?? "Not assigned"} /><Row k="Order" v={s.order ?? "Several"} />
            <Row k="Route" v={s.route} /><Row k="Cartons" v={s.cartons} /><Row k="Weight" v={s.kg ? `${n(s.kg)} kg` : "Not weighed"} /><Row k="Readiness" v={s.ready ? "Staged, ready to load" : "Loaded"} />
            <Row k="Open exceptions" v={snapshot.exceptions.filter((e) => e.entity === s.unit || e.entity === s.shipment).length} />
          </dl>
          <div className="flex gap-2">
            {(s.order || s.shipment) && <Button size="sm" variant="outline" onClick={() => props.onFollow(s.order ?? s.shipment!)}>Follow</Button>}
            <Button size="sm" variant="outline" asChild><Link href="/outbound/staging">Open staging</Link></Button>
          </div>
        </>
      );
    }
  }
}

function LocationBody({ code, snapshot, onFollow, onLocate, stock, layer, onSelect, levelShown, onLevelShown, onRackView, replaying }: Props & { code: string }) {
  const [loaded, setLoaded] = useState<{ key: string; detail: LocationDetail | null } | null>(null);
  const key = `${code}|${snapshot.highWater}|${snapshot.mode}`;
  useEffect(() => {
    if (replaying) return;
    let live = true;
    void ask(`/api/twin/detail?location=${encodeURIComponent(code)}`).then(async (r) => {
      if (live) setLoaded({ key, detail: r.ok ? await r.json() : null });
    });
    return () => { live = false; };
  }, [key, code, replaying]);

  const face = /^R\d\d-/.test(code) ? code.slice(0, 3) : null;
  const state = stock.get(code);
  const detail = loaded?.detail?.code === code ? loaded.detail : null;

  return (
    <>
      <h3 className="font-mono text-base font-semibold">{code}</h3>
      {accessUnverified(code) && <p className="rounded-md bg-tone-warning p-2 text-xs text-tone-warning-fg">{ACCESS_NOTE}</p>}
      {replaying ? (
        <dl>
          <Row k="Pieces then" v={n(state?.pieces ?? 0)} /><Row k="Coils then" v={n(state?.coils ?? 0)} />
          <Row k="Products" v={state?.skus.join(", ") || "None"} /><Row k="Licence plates" v={state?.lpns.join(", ") || "None"} />
        </dl>
      ) : !detail ? (
        <p className="text-sm text-muted-foreground">{loaded?.key === key ? "No record for this position." : "Loading the record…"}</p>
      ) : (
        <>
          {detail.blocked && <p className="rounded-md bg-tone-warning p-2 text-sm text-tone-warning-fg">{detail.blocked}</p>}
          {!detail.stock.length && <p className="text-sm text-muted-foreground">{state?.reserved ? "Empty and reserved for incoming stock." : "Empty."}</p>}
          {detail.totals.map((t) => (
            <dl key={t.uom} className="grid grid-cols-4 gap-1 text-center text-xs">
              {([["Physical", t.physical], ["Available", t.available], ["Allocated", t.allocated], ["Held", t.held]] as const).map(([k, v]) => (
                <div key={k} className="rounded-md border p-1"><dt className="text-muted-foreground">{k}</dt><dd className="text-base font-semibold tabular-nums">{n(v)}</dd><dd className="text-muted-foreground">{t.uom}</dd></div>
              ))}
            </dl>
          ))}
          {detail.stock.map((s, i) => (
            <div key={i} className="rounded-md border p-2">
              <div className="flex gap-2">
                <ProductThumb family={s.family} />
                <div className="min-w-0">
                  <Link href={`/products/${s.sku}`} className="text-sm font-semibold underline">{s.sku}</Link>
                  <p className="truncate text-xs text-muted-foreground">{s.name}</p>
                </div>
              </div>
              <dl className="mt-1">
                <Row k="Licence plate" v={s.lpn ?? "Loose stock"} /><Row k="Supplier" v={s.supplier} /><Row k="Lot" v={s.lot} />
                <Row k="Received" v={`${time(s.receivedAt)} · ${s.ageDays} days`} /><Row k="Quantity" v={`${n(s.quantity)} ${s.uom}`} />
                <Row k="Stock status" v={s.bucket} /><Row k="Condition" v={s.condition.toLowerCase().replaceAll("_", " ")} /><Row k="ABC (velocity)" v={s.velocity} /><Row k="Weight" v={`${n(s.weightKg)} kg`} />
              </dl>
            </div>
          ))}
          <dl>
            <Row k="Last movement" v={detail.last ? <Link className="underline" href={`/transactions?q=${code}`}>{detail.last.type.toLowerCase().replaceAll("_", " ")}, {time(detail.last.at)}</Link> : "None"} />
            {detail.last?.by && <Row k="Last operator" v={detail.last.by} />}
            <Row k="Open tasks" v={detail.tasks.length ? detail.tasks.map((t) => `${t.label} (${t.status})`).join(", ") : "None"} />
          </dl>
          {detail.exceptions.map((e) => <Link key={e.title} href={e.href} className="block text-sm text-tone-danger-fg underline">{e.title}</Link>)}
          <div className="flex flex-wrap gap-2">
            {(detail.stock[0]?.lpn || detail.stock[0]?.sku) && (
              <Button size="sm" onClick={() => onFollow(detail.stock[0].lpn ?? detail.stock[0].sku)}><Route aria-hidden /> Follow product</Button>
            )}
            {detail.stock[0] && (
              <Button size="sm" variant="outline" onClick={() => onLocate(snapshot.locations.filter((l) => l.pieces + l.coils > 0 && l.skus.includes(detail.stock[0].sku)).map((l) => l.code))}>
                <LocateFixed aria-hidden /> Highlight related stock
              </Button>
            )}
            {detail.actions.map((a) => <Button key={a.label} size="sm" variant="outline" asChild><Link href={a.href}>{a.label}</Link></Button>)}
          </div>
          {detail.countable && <ActionForm op="c.planCount" data={{ type: "LOCATION", locations: code }} label="Request cycle count" variant="outline" />}
        </>
      )}
      {face && (
        <>
          <Elevation face={face} stock={stock} layer={layer} selected={code} level={levelShown} onLevel={onLevelShown} onPick={(c) => onSelect({ kind: "location", id: c })} />
          <Button size="sm" variant="outline" onClick={() => onRackView(face)}>View rack {face} in detail</Button>
        </>
      )}
    </>
  );
}
