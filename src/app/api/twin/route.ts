import { currentSnapshot } from "@/server/twin/view";
import { currentUser } from "@/server/session";

/** One batched picture of the warehouse. The screen polls this; it never polls per item. */
export async function GET(request: Request) {
  if (!(await currentUser())) return new Response("Not signed in", { status: 401 });
  const days = Number(new URL(request.url).searchParams.get("pickDays"));
  const { snapshot, info } = await currentSnapshot(Number.isInteger(days) && days >= 1 && days <= 365 ? days : undefined);
  return Response.json({ snapshot, info }, { headers: { "Cache-Control": "no-store" } });
}
