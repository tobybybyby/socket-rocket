import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../generated/prisma/client";
import { existsSync } from "node:fs";

export const databaseUrl = () => process.env.DATABASE_URL ?? "file:./prisma/dev.db";

export function createClient(url = databaseUrl()) {
  return new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
}

const holder = globalThis as unknown as { voltflowClients?: Map<string, PrismaClient> };
const clients = () => (holder.voltflowClients ??= new Map());

/** One shared client per database file per server process. */
export function clientFor(url: string): PrismaClient {
  let client = clients().get(url);
  if (!client) clients().set(url, (client = createClient(url)));
  return client;
}

export async function releaseClient(url: string) {
  await clients().get(url)?.$disconnect();
  clients().delete(url);
}

export const SIM_COOKIE = "voltflow_sim";
/** The guided demonstration has its own database, so it can be reset without touching recorded work. */
export const simDatabaseUrl = () => process.env.SIM_DATABASE_URL ?? "file:./prisma/sim.db";

/** True when this browser is looking at the demonstration dataset. Outside a request it is false. */
export async function inSimulation() {
  try {
    const { cookies } = await import("next/headers");
    return (await cookies()).get(SIM_COOKIE)?.value === "1" && existsSync(simDatabaseUrl().slice("file:".length));
  } catch {
    return false;
  }
}

export async function getDb(): Promise<PrismaClient> {
  return clientFor((await inSimulation()) ? simDatabaseUrl() : databaseUrl());
}

/** The clock screens use: the simulated time inside the demonstration, otherwise the real time. The demonstration day has a running clock. */
export async function appNow(): Promise<Date> {
  if (!(await inSimulation())) return new Date();
  const meta = clientFor(simDatabaseUrl()).systemMeta;
  const offset = await meta.findUnique({ where: { key: "simOffset" } });
  if (offset) return new Date(Date.now() + Number(offset.value));
  const clock = await meta.findUnique({ where: { key: "simClock" } });
  return clock ? new Date(clock.value) : new Date();
}
