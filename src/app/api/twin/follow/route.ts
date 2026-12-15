import type { RoleCode } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { currentUser } from "@/server/session";
import { follow } from "@/server/twin/records";

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const found = await follow(await getDb(), new URL(request.url).searchParams.get("q") ?? "", { role: user.role as RoleCode }, await appNow());
  return found ? Response.json(found) : new Response("Nothing is recorded under that code.", { status: 404 });
}
