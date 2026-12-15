/** Adds inbound demonstration data and outbound master data to an existing database without removing anything. */
import { ensureControl } from "../src/server/control/setup";
import "dotenv/config";
import { createClient, databaseUrl } from "../src/server/db";
import { ensureInbound } from "../src/server/inbound/seed";
import { ensureOutbound } from "../src/server/outbound/seed";
import { verifyLedger } from "../src/server/ledger";

if (process.env.DEMO_MODE !== "true") {
  console.error("Refusing to add demonstration data: DEMO_MODE is not 'true'.");
  process.exit(1);
}
const db = createClient(databaseUrl());
const added = await ensureInbound(db);
const outbound = await ensureOutbound(db);
await ensureControl(db);
const check = await verifyLedger(db);
console.log(`${added ? "Inbound demonstration data added" : "Inbound demonstration data already present"}: ${check.transactions} transactions, ${check.mismatches.length} ledger mismatches. Outbound master data ${outbound ? "added" : "already present"}.`);
await db.$disconnect();
