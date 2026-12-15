import type { RoleCode } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { currentUser } from "@/server/session";
import { locationDetail } from "@/server/twin/records";

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const code = new URL(request.url).searchParams.get("location") ?? "";
  const detail = await locationDetail(await getDb(), code, { role: user.role as RoleCode }, await appNow());
  return detail ? Response.json(detail) : new Response("Unknown location", { status: 404 });
}
