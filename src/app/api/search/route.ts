import { getDb } from "@/server/db";
import { search } from "@/server/search";
import { currentUser } from "@/server/session";

export async function GET(request: Request) {
  if (!(await currentUser())) return new Response("Not signed in", { status: 401 });
  const q = new URL(request.url).searchParams.get("q") ?? "";
  return Response.json(await search(await getDb(), q));
}
