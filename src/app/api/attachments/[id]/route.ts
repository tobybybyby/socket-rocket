import { getDb } from "@/server/db";
import { currentUser } from "@/server/session";

export async function GET(_: Request, { params }: RouteContext<"/api/attachments/[id]">) {
  if (!(await currentUser())) return new Response("Unauthorised", { status: 401 });
  const id = Number((await params).id);
  const file = Number.isInteger(id) ? await (await getDb()).attachment.findUnique({ where: { id } }) : null;
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(file.data), {
    headers: { "Content-Type": file.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" },
  });
}
