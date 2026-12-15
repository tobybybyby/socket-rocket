import { getDb } from "@/server/db";
import { currentUser } from "@/server/session";
import { spatialValidation } from "@/server/twin/validation";

export async function GET() {
  if (!(await currentUser())) return new Response("Not signed in", { status: 401 });
  return Response.json(await spatialValidation(await getDb()), { headers: { "Cache-Control": "no-store" } });
}
