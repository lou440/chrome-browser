import { and, desc, eq, ilike, or } from "drizzle-orm";
import { db } from "@/db";
import { history } from "@/db/schema";
import { isValidCid } from "@/lib/browser/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function bad() {
  return Response.json({ error: "bad request" }, { status: 400 });
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const cid = sp.get("cid");
  if (!isValidCid(cid)) return bad();
  const q = (sp.get("q") ?? "").trim().slice(0, 200);
  const limit = Math.min(500, Math.max(1, Number(sp.get("limit")) || 200));
  const where = q
    ? and(
        eq(history.clientId, cid),
        or(
          ilike(history.title, `%${q.replace(/[%_\\]/g, "\\$&")}%`),
          ilike(history.url, `%${q.replace(/[%_\\]/g, "\\$&")}%`),
        ),
      )
    : eq(history.clientId, cid);
  const rows = await db
    .select()
    .from(history)
    .where(where)
    .orderBy(desc(history.visitedAt))
    .limit(limit);
  return Response.json({ history: rows });
}

export async function DELETE(req: Request) {
  const sp = new URL(req.url).searchParams;
  const cid = sp.get("cid");
  if (!isValidCid(cid)) return bad();
  if (sp.get("all") === "1") {
    await db.delete(history).where(eq(history.clientId, cid));
    return Response.json({ ok: true });
  }
  const id = Number(sp.get("id"));
  if (!Number.isInteger(id)) return bad();
  await db
    .delete(history)
    .where(and(eq(history.id, id), eq(history.clientId, cid)));
  return Response.json({ ok: true });
}
