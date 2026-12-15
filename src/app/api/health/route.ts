import { connection } from "next/server";
import { getDb } from "@/server/db";
import { verifyLedger } from "@/server/ledger";
import { isDemoMode } from "@/server/session";

export async function GET() {
  await connection();
  try {
    const check = await verifyLedger(await getDb());
    const healthy = check.mismatches.length === 0;
    return Response.json(
      {
        status: healthy ? "ok" : "ledger-mismatch",
        demoMode: isDemoMode(),
        transactions: check.transactions,
        balances: check.balances,
        mismatches: check.mismatches.length,
      },
      { status: healthy ? 200 : 500 },
    );
  } catch {
    return Response.json({ status: "database-unavailable" }, { status: 503 });
  }
}
