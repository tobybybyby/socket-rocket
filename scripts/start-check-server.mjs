// A second copy of the built app for automated browser checks. It works on a fresh copy of the
// database and on its own demonstration database, so checks cannot disturb the main server.
import Database from "better-sqlite3";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";

for (const file of ["prisma/check.db", "prisma/check.db-wal", "prisma/check.db-shm"]) rmSync(file, { force: true });
const source = new Database("prisma/dev.db", { readonly: true });
await source.backup("prisma/check.db");
source.close();

spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "localhost", "-p", "3219"], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: "file:./prisma/check.db", SIM_DATABASE_URL: "file:./prisma/sim-check.db" },
});
