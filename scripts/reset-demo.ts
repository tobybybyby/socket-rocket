/** Deletes the local database, re-applies migrations and seeds demonstration data. Demo Mode only. */
import { ensureControl } from "../src/server/control/setup";
import "dotenv/config";
import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createClient, databaseUrl } from "../src/server/db";
import { seedDemo } from "../src/server/demo-seed";
import { ensureInbound } from "../src/server/inbound/seed";
import { ensureOutbound } from "../src/server/outbound/seed";
import { verifyLedger } from "../src/server/ledger";

if (process.env.DEMO_MODE !== "true") {
  console.error("Refusing to reset: DEMO_MODE is not 'true'.");
  process.exit(1);
}
const url = databaseUrl();
if (!url.startsWith("file:")) {
  console.error("Refusing to reset a database that is not a local SQLite file.");
  process.exit(1);
}
const file = url.slice("file:".length);
try {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
} catch {
  console.error("The database is in use. Stop the running application and try again.");
  process.exit(1);
}
execSync("npx prisma migrate deploy", { stdio: "inherit" });

const db = createClient(url);
await seedDemo(db);
await ensureInbound(db);
await ensureOutbound(db);
await ensureControl(db);
const check = await verifyLedger(db);
console.log(
  `Demo data ready: ${check.transactions} transactions, ${check.balances} balances, ${check.mismatches.length} ledger mismatches.`,
);
await db.$disconnect();
