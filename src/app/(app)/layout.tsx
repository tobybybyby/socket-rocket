import { connection } from "next/server";
import { when } from "@/components/inbound/parts";
import { HideOn } from "@/components/shell/hide-on";
import { Sidebar } from "@/components/shell/sidebar";
import { TopBar } from "@/components/shell/topbar";
import { ROLES } from "@/domain/rbac";
import { SimBar } from "@/components/inbound/sim-bar";
import { appNow, getDb, inSimulation } from "@/server/db";
import { SimControls } from "@/components/outbound/sim-controls";
import { SCENARIOS as FULFILMENT } from "@/server/outbound/scenarios";
import { exitSimulation } from "@/server/sim-actions";
import { loadDemoDay, loadOutbound, loadSim, SCENARIOS } from "@/server/sim";
import { CONTROL_SCENARIOS, loadControlSim } from "@/server/control/simulation";
import Link from "next/link";
import { openExceptions } from "@/server/exceptions";
import { requireUser } from "@/server/session";
import { TitleSync } from "@/components/shell/title-sync";

export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  const user = await requireUser();
  const db = await getDb();
  const [users, alerts, blocks] = await Promise.all([
    db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    openExceptions(db, await appNow()),
    db.scheduleBlock.findMany(),
  ]);
  const simulated = await inSimulation();
  const sim = simulated ? await loadSim() : null;
  const out = simulated && !sim ? await loadOutbound() : null;
  const day = simulated && !sim && !out ? await loadDemoDay() : null;
  const control = simulated && !sim && !out && !day ? await loadControlSim() : null;
  // One switchable persona per role, plus whoever is selected now.
  const personas = users.filter((u, i) => u.code === user.code || (!users.some((v) => v.role === u.role && v.code === user.code) && users.findIndex((v) => v.role === u.role) === i));
  const badges = {
    "/": alerts.filter((a) => a.severity === "critical").length,
    "/inventory": alerts.filter((a) => a.department === "Purchasing" || a.department === "Replenishment").length,
  };

  return (
    <div className="flex min-h-screen">
      <TitleSync />
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-2">
        Skip to content
      </a>
      <Sidebar badges={badges} />
      <div className="min-w-0 flex-1">
        <TopBar
          user={{ code: user.code, name: user.name, role: ROLES[user.role] }}
          personas={personas.map((u) => ({ code: u.code, label: u.name.replace(/^Demo /, "") }))}
          alerts={alerts}
          badges={badges}
          blocks={blocks}
        />
        {/* The digital twin has its own demonstration controls and mode indicator. */}
        <HideOn path="/map">
        {sim && (
          <SimBar
            scenario={sim.scenario}
            title={SCENARIOS[sim.scenario].title}
            clock={when(new Date(sim.flow.clock))}
            unloaded={sim.flow.unloaded}
            stored={sim.flow.log.filter((e) => e.text.includes("now available")).length}
            total={SCENARIOS[sim.scenario].spec.lines.reduce((n, l) => n + l.pallets, 0)}
            last={sim.flow.log.at(-1)?.text ?? "Ready. Press Play, or Next step to go one event at a time."}
            finished={sim.flow.events.length === 0}
          />
        )}
        {out && (
          <SimControls
            scenario={out.scenario}
            title={FULFILMENT[out.scenario].title}
            clock={when(new Date(out.clock))}
            step={out.index}
            total={FULFILMENT[out.scenario].steps.length}
            next={FULFILMENT[out.scenario].steps[out.index]?.title ?? null}
            last={out.log.at(-1)?.text ?? "Ready. Press Play, or Next event to go one step at a time."}
          />
        )}
        {day && (
          <aside aria-label="Demonstration day" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b-2 border-tone-warning-fg bg-tone-warning px-3 py-2 text-sm text-tone-warning-fg lg:px-4">
            <b>Simulated data · Demonstration day {day.day}</b>
            <span>{day.orders} orders, {day.lines} lines. Isolated copy; recorded data is not changed.</span>
            <span>Demonstration time {when(await appNow())}</span>
            <form action={exitSimulation} className="ml-auto">
              <input type="hidden" name="to" value="/orders" />
              <button className="rounded-md border border-current px-2 py-0.5 text-xs font-medium">Exit demo day</button>
            </form>
          </aside>
        )}
        {control && (
          <aside aria-label="Inventory and exception demonstration" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b-2 border-tone-warning-fg bg-tone-warning px-3 py-2 text-sm text-tone-warning-fg lg:px-4">
            <b>Simulated data · Scenario {control.scenario}: {CONTROL_SCENARIOS[control.scenario].title}</b>
            <span>Isolated copy; recorded data is not changed. Demonstration time {when(await appNow())}</span>
            <Link href="/returns/simulation" className="ml-auto rounded-md border border-current px-2 py-0.5 text-xs font-medium">Controls and exit</Link>
          </aside>
        )}
        </HideOn>
        <main id="content" className="mx-auto w-full max-w-[1760px] space-y-4 p-3 lg:p-4">
          {children}
        </main>
      </div>
    </div>
  );
}
