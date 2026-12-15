/** A throwaway SQLite database with the real migrations applied, triggers included. */
import Database from "better-sqlite3";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "../src/server/db";

/** With `from`, starts as a copy of an already seeded database instead of an empty one. */
export function createTempDb(from?: string) {
  const dir = mkdtempSync(join(tmpdir(), "voltflow-"));
  const file = join(dir, "test.db");
  if (from) copyFileSync(from.slice("file:".length), file);
  const sqlite = new Database(file);
  const migrations = "prisma/migrations";
  for (const name of from ? [] : readdirSync(migrations).sort()) {
    if (statSync(join(migrations, name)).isDirectory()) {
      sqlite.exec(readFileSync(join(migrations, name, "migration.sql"), "utf8"));
    }
  }
  // Tests only: write-ahead logging spares a journal file for every one of the thousands of seed postings.
  sqlite.pragma("journal_mode = WAL");
  sqlite.close();
  const db = createClient(`file:${file}`);
  return {
    db,
    url: `file:${file}`,
    async dispose() {
      await db.$disconnect();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
