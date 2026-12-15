import { getDb } from "@/server/db";
import { currentUser } from "@/server/session";
import { replay } from "@/server/twin/records";

export async function GET(request: Request) {
  if (!(await currentUser())) return new Response("Not signed in", { status: 401 });
  const params = new URL(request.url).searchParams;
  const from = new Date(params.get("from") ?? "");
  const to = new Date(params.get("to") ?? "");
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) return new Response("Choose a start time before the end time.", { status: 400 });
  return Response.json(await replay(await getDb(), from, to));
}
