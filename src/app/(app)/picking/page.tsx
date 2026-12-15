import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { hhmm } from "@/components/inbound/parts";
import { Badge, Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, ProgressBar, Section } from "@/components/page-parts";
import { planningHours, PROFILE } from "@/domain/outbound";
import { words } from "@/domain/labels";
import { appNow, getDb } from "@/server/db";
import { atHour, dayKey } from "@/server/outbound/core";
import { waveBoard } from "@/server/outbound/views";
import { availablePickers } from "@/server/outbound/waves";

export const metadata = { title: "Wave planning" };

const TIMELINE: [string, number, number, string][] = [
  ["Refill before 09:00", 6, 9, "bg-tone-special text-tone-special-fg"],
  ["Refill between waves", 11.5, 13.5, "bg-tone-special text-tone-special-fg"],
  ["Main refill", 16, 18, "bg-tone-special text-tone-special-fg"],
  ["Pick wave 1", 7, 9, "bg-tone-success text-tone-success-fg"],
  ["Pick wave 2", 9.5, 13, "bg-tone-success text-tone-success-fg"],
  ["Pack and VAS", 7.5, 13.5, "bg-muted"],
  ["Load wave 1", 9, 11.5, "bg-tone-warning text-tone-warning-fg"],
  ["Load wave 2", 13.5, 16, "bg-tone-warning text-tone-warning-fg"],
];
const FROM = 6;
const TO = 18;
const pos = (h: number) => `${((h - FROM) / (TO - FROM)) * 100}%`;

export default async function WavePlanning(props: PageProps<"/picking">) {
  const { day: chosen } = (await props.searchParams) as { day?: string };
  const db = await getDb();
  const now = await appNow();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(chosen ?? "") ? chosen! : dayKey(now);
  const [board, pickers, unplanned] = await Promise.all([
    waveBoard(db, now, day),
    availablePickers(db),
    db.outboundOrder.count({ where: { waveId: null, confirmedAt: { not: null }, releasedAt: null, stage: { not: "CANCELLED" }, dueAt: { lte: atHour(day, 23.99) } } }),
  ]);
  const hour = (now.getTime() - atHour(day, 0).getTime()) / 3_600_000;

  return (
    <>
      <ModuleHeader module="picking" current="/picking" title="Wave planning" description={`Delivery day ${day}. Store orders closed at 15:00 the day before. ${pickers.length} pickers available.`}>
        <form className="flex items-center gap-2">
          <input type="date" name="day" defaultValue={day} className="field" aria-label="Delivery day" />
          <button className="text-sm text-primary underline">Show</button>
        </form>
        <ActionForm op="o.planWaves" data={{ day }} label={`Plan ${unplanned} unassigned orders`} size="lg" />
      </ModuleHeader>

      <Section title="Daily timeline" description="Vehicle departures at 11:30 and 16:00. Breaks are staggered inside each picking window.">
        <div className="min-w-[640px]">
          <div className="relative h-4 text-[11px] text-muted-foreground">
            {Array.from({ length: TO - FROM + 1 }, (_, i) => (
              <span key={i} className="absolute -translate-x-1/2 tabular-nums" style={{ left: pos(FROM + i) }}>{FROM + i}</span>
            ))}
          </div>
          <div className="relative mt-1">
            {TIMELINE.map(([label, a, b, tone]) => (
              <div key={label} className="relative h-6">
                <span className={`absolute top-0.5 h-5 truncate rounded px-1.5 text-[11px] leading-5 ${tone}`} style={{ left: pos(a), width: `calc(${pos(b)} - ${pos(a)})` }}>{label}</span>
              </div>
            ))}
            {[11.5, 16].map((h) => (
              <span key={h} className="absolute inset-y-0 w-0.5 bg-destructive" style={{ left: pos(h) }} title="Departure deadline" />
            ))}
            {hour >= FROM && hour <= TO && <span className="absolute inset-y-0 w-0.5 bg-primary" style={{ left: pos(hour) }} title={`Now ${hhmm(now)}`} />}
          </div>
        </div>
      </Section>

      <div className="grid gap-4 xl:grid-cols-2">
        {board.map((w) => {
          const code = w.wave?.code;
          const state = w.wave?.stage ?? "PLANNING";
          const late = w.lateMinutes > 0 && w.orders.length > 0;
          return (
            <Section
              key={w.plan.seq}
              title={`${w.plan.name}${code ? ` · ${code}` : ""}`}
              description={`Pick ${hhmm(atHour(day, w.plan.pickStart))}–${hhmm(w.pickEnd)}, load from ${hhmm(atHour(day, w.plan.loadStart))}, depart by ${hhmm(w.departBy)}`}
              actions={<Badge tone={state === "PAUSED" ? "warning" : state === "CLOSED" ? "neutral" : state === "RELEASED" ? "success" : "info"}>{words(state)}</Badge>}
            >
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <span className="text-3xl font-semibold tabular-nums">{w.completion}%</span>
                  <div className="flex-1">
                    <ProgressBar value={w.completion} max={100} label={`${w.plan.name} picking progress`} />
                    <p className="mt-1 text-xs text-muted-foreground">
                      {w.orders.length ? (w.eta ? `Picking expected to finish ${hhmm(w.eta)}` : w.completion === 100 ? "Picking complete" : "No picker available") : "No orders in this wave"}
                    </p>
                  </div>
                  {w.orders.length > 0 && <Badge tone={late ? "danger" : "success"}>{late ? (Number.isFinite(w.lateMinutes) ? `${w.lateMinutes} min late` : "No staff") : "On time"}</Badge>}
                </div>
                <Facts
                  items={[
                    ["Orders / lines", `${w.orders.length} / ${w.lines}`],
                    ["Full cartons / coils", `${w.cartons} / ${w.coils}`],
                    ["Kits / full pallets", `${w.kits} / ${w.pallets}`],
                    ["Allocated", `${w.allocatedPct}%, ${w.shortLines} short lines`],
                    ["Labour required / available", `${w.requiredHours.toFixed(1)} h / ${w.availableHours.toFixed(1)} h`],
                    ["Pickers assigned / needed", `${w.workers} / ${w.staffNeeded}`],
                    ["Vehicle trips / departed", `${w.trips} / ${w.departed}`],
                  ]}
                />
                {w.requiredHours > w.availableHours && (
                  <p className="rounded-md bg-tone-danger px-3 py-2 text-sm text-tone-danger-fg">
                    Short of {(w.requiredHours - w.availableHours).toFixed(1)} labour hours. Add pickers, move orders to the other wave or agree a later departure.
                  </p>
                )}
                {code && w.orders.length > 0 && (
                  <div className="flex flex-wrap items-start gap-2 border-t pt-3">
                    {w.orders.some((o) => !o.releasedAt) && state !== "CLOSED" && (
                      <>
                        <ActionForm op="o.release" data={{ wave: code }} label="Release wave" size="lg" />
                        <ActionForm op="o.release" data={{ wave: code, allowShort: "on" }} label="Release, short lines too" variant="outline" size="lg" />
                      </>
                    )}
                    {state === "RELEASED" && <ActionForm op="o.waveState" data={{ wave: code, action: "pause" }} label="Pause" variant="outline" size="lg" />}
                    {state === "PAUSED" && <ActionForm op="o.waveState" data={{ wave: code, action: "resume" }} label="Resume" size="lg" />}
                    {w.orders.some((o) => o.releasedAt) && state !== "CLOSED" && (
                      <>
                        <ActionDialog op="o.assignWorkers" data={{ wave: code }} label="Assign pickers" size="lg" submit="Share the open tasks">
                          <div className="max-h-64 space-y-1 overflow-y-auto">
                            {pickers.map((p) => (
                              <label key={p.id} className="flex items-center gap-2 text-sm">
                                <input type="checkbox" name="userId" value={p.id} defaultChecked /> {p.name}
                              </label>
                            ))}
                          </div>
                        </ActionDialog>
                        <ActionForm op="o.planTrips" data={{ wave: code }} label="Plan vehicle trips" variant="outline" size="lg" />
                        <ActionForm op="o.waveState" data={{ wave: code, action: "close" }} label="Close wave" variant="outline" size="lg" />
                      </>
                    )}
                  </div>
                )}
                {w.orders.length > 0 && (
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">Orders in this wave</summary>
                    <ul className="mt-2 max-h-64 divide-y overflow-y-auto text-sm">
                      {w.orders.map((o) => (
                        <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                          <span>
                            <CodeLink href={`/orders/${o.orderNo}`}>{o.orderNo}</CodeLink> {o.customer.name} · {words(o.stage)}
                            {o.lines.some((l) => l.shortQty > 0) && <span className="ml-1 text-xs text-tone-warning-fg">short</span>}
                          </span>
                          {!o.releasedAt && code && (
                            <span className="flex gap-1">
                              <ActionForm op="o.moveOrder" data={{ orderNo: o.orderNo, wave: "" }} label="Remove" variant="outline" />
                              {board[w.plan.seq === 1 ? 1 : 0].wave && <ActionForm op="o.moveOrder" data={{ orderNo: o.orderNo, wave: board[w.plan.seq === 1 ? 1 : 0].wave!.code }} label="Move to other wave" variant="outline" />}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </Section>
          );
        })}
      </div>

      <Section title="Planning reference" description={`At ${PROFILE.ordersPerDay} orders and 4,000 lines a day the picking work is ${planningHours(4000).toFixed(1)} hours: wave 1 about ${planningHours(1200).toFixed(1)}, wave 2 about ${planningHours(2800).toFixed(1)}. The figures above come from the actual lines.`}>
        <Field label="Method rates">
          <span className="text-sm">Full carton 60 lines per hour · carton flow 99 · wire 65</span>
        </Field>
      </Section>
    </>
  );
}
