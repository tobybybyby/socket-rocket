/** Every guided scenario and the demonstration day run to the end on the demonstration dataset. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemo } from "../src/server/demo-seed";
import { ensureInbound } from "../src/server/inbound/seed";
import { verifyLedger } from "../src/server/ledger";
import { metrics, newScenario, prepareDay, runStep, scenarioSteps, SCENARIOS, type ScenarioKey } from "../src/server/outbound/scenarios";
import { ensureOutbound } from "../src/server/outbound/seed";
import { forwardLine, kpis, resources, stageQueues, stagingBoard, waveBoard } from "../src/server/outbound/views";
import { createTempDb } from "./temp-db";

const NOW = new Date("2026-12-14T09:00:00+07:00");

// Seeded once; every test starts from its own copy.
let base: ReturnType<typeof createTempDb>;
beforeAll(async () => {
  base = createTempDb();
  await seedDemo(base.db, NOW);
  await ensureInbound(base.db, NOW);
  await ensureOutbound(base.db);
  await base.db.$disconnect();
}, 300_000);
afterAll(() => base.dispose());
const dataset = () => createTempDb(base.url);

describe("guided fulfilment scenarios", () => {
  for (const key of Object.keys(SCENARIOS) as ScenarioKey[]) {
    it(`scenario ${key} runs every step`, async () => {
      const temp = dataset();
      try {
        const state = await newScenario(temp.db, key, NOW);
        while (await runStep(temp.db, state));
        expect(state.index).toBe(scenarioSteps(key).length);
        expect((await verifyLedger(temp.db)).mismatches).toEqual([]);
        const orders = await temp.db.outboundOrder.findMany({ where: { orderNo: { in: state.orderNos } }, include: { lines: true } });
        for (const o of orders) {
          expect(o.deliveredAt, `${o.orderNo} ${o.stage}`).not.toBeNull();
          for (const l of o.lines) expect(l.shippedQty, `${key} line ${l.id}`).toBe(l.orderedQty);
        }
        if (key !== "E") expect(orders.length).toBeGreaterThan(0);
        if (key === "F") expect(state.log.some((e) => e.text.includes("Scan refused"))).toBe(true);
        if (key === "C") expect(state.log.some((e) => e.text.includes("outside tolerance"))).toBe(true);
        if (key === "G") expect(await temp.db.inboundPallet.count({ where: { visit: { inboundOrder: { asnNo: state.flow!.asnNo } }, availableAt: { not: null } } })).toBe(2);
        const after = await metrics(temp.db);
        if (key !== "E" && key !== "G") expect(after.physical).toBeLessThan(state.before.physical);
      } finally {
        temp.dispose();
      }
    }, 180_000);
  }
});

describe("demonstration day", () => {
  it("leaves work in progress that every read model can show", async () => {
    const temp = dataset();
    try {
      const day = await prepareDay(temp.db, NOW, 40);
      expect(day.orders).toBe(40);
      expect((await verifyLedger(temp.db)).mismatches).toEqual([]);
      const now = day.clock;
      const [waves, line, lanes, queues, people, measures] = await Promise.all([
        waveBoard(temp.db, now, day.day), forwardLine(temp.db, now), stagingBoard(temp.db, now), stageQueues(temp.db, now), resources(temp.db), kpis(temp.db, now),
      ]);
      expect(waves.reduce((n, w) => n + w.orders.length, 0)).toBe(40);
      expect(line.lanes.length).toBe(162);
      expect(lanes.length).toBe(8);
      expect(queues.length).toBeGreaterThan(0);
      expect(people.length).toBeGreaterThan(0);
      expect(measures.length).toBeGreaterThan(5);
      expect(await temp.db.outboundOrder.count({ where: { dispatchedAt: { not: null } } })).toBeGreaterThan(0);
      expect(await temp.db.shipment.count({ where: { stage: "LOADING" } })).toBeGreaterThan(0);
      expect(await temp.db.allocation.count({ where: { status: "OPEN" } })).toBeGreaterThan(0);
      // Stock reserved and not yet picked never exceeds what is on the shelf.
      const open = await temp.db.allocation.groupBy({ by: ["skuId", "locationId", "lotId"], where: { status: "OPEN" }, _sum: { quantity: true } });
      for (const a of open) {
        const held = await temp.db.inventoryBalance.aggregate({ where: { skuId: a.skuId, locationId: a.locationId, lotId: a.lotId, status: "AVAILABLE" }, _sum: { quantity: true } });
        expect(held._sum.quantity ?? 0).toBeGreaterThanOrEqual(a._sum.quantity ?? 0);
      }
    } finally {
      temp.dispose();
    }
  }, 300_000);
});
