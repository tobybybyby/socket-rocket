/**
 * The Digital Twin was written against /api/twin* endpoints. In the Pages demo those addresses are
 * answered here, from the synthetic dataset, before any network request is made. Nothing is sent
 * to a server; a request for an address that is not mocked fails visibly instead of going out.
 */
import { zoneMetrics } from "@/server/analytics/zones";
import { loadFacts, filterFrom } from "./analytics-store";
import { loadData } from "./data";

type Detail = { code: string; type: string; blocked: string | null; stock: unknown[]; totals: unknown[]; last: null; tasks: unknown[]; exceptions: unknown[]; actions: unknown[]; countable: boolean };

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const text = (message: string, status: number) => new Response(message, { status });

async function handle(url: URL, method: string): Promise<Response> {
  const path = url.pathname;
  if (path === "/api/twin") return json(await loadData("twin.json"));
  if (path === "/api/twin/detail") {
    const code = url.searchParams.get("location") ?? "";
    const all = await loadData<Record<string, Detail>>("twin-detail.json");
    if (all[code]) return json(all[code]);
    const twin = await loadData<{ snapshot: { locations: { code: string; type: string }[] } }>("twin.json");
    const known = twin.snapshot.locations.find((l) => l.code === code);
    return known ? json({ code, type: known.type, blocked: null, stock: [], totals: [], last: null, tasks: [], exceptions: [], actions: [], countable: false } satisfies Detail) : text("Unknown location", 404);
  }
  if (path === "/api/twin/follow") {
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const found = (await loadData<Record<string, unknown>>("twin-follow.json"))[q];
    return found ? json(found) : text("Nothing is recorded under that code in the demonstration dataset. Try a SKU code, a licence plate, an order number or an ASN number from the tables.", 404);
  }
  if (path === "/api/twin/replay") return json(await loadData("twin-replay.json"));
  if (path === "/api/twin/validation") return json(await loadData("twin-validation.json"));
  if (path === "/api/twin/sim") return text("Guided simulations that post to the ledger need the full application. The Pages demo is read-only here.", 403);
  if (path === "/api/analytics/zones") {
    const { facts } = await loadFacts();
    const { filter, window } = filterFrom(url.searchParams, facts.now);
    return json(zoneMetrics(facts, filter, window.key));
  }
  if (path.startsWith("/api/attachments/")) return text("Attachments are not part of the demonstration dataset.", 404);
  return text(`${method} ${path} needs the full application and is not available in the Pages demo.`, 501);
}

export function installApiMock() {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, window.location.href);
    if (url.origin === window.location.origin && url.pathname.startsWith("/api/")) {
      try {
        return await handle(url, (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase());
      } catch (e) {
        return text(e instanceof Error ? e.message : "The demonstration data could not be read.", 500);
      }
    }
    return real(input, init);
  };
}
