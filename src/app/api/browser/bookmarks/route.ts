import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { bookmarks } from "@/db/schema";
import { isValidCid } from "@/lib/browser/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function bad(msg = "bad request", status = 400) {
  return Response.json({ error: msg }, { status });
}

function cleanUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  try {
    const p = new URL(u.trim());
    if (p.protocol !== "http:" && p.protocol !== "https:") return null;
    return p.toString().slice(0, 2000);
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const cid = new URL(req.url).searchParams.get("cid");
  if (!isValidCid(cid)) return bad();
  const rows = await db
    .select()
    .from(bookmarks)
    .where(eq(bookmarks.clientId, cid))
    .orderBy(asc(bookmarks.createdAt));
  return Response.json({ bookmarks: rows });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || !isValidCid(body.cid)) return bad();
  const url = cleanUrl(body.url);
  if (!url) return bad("只能加入 http / https 網址");
  const title =
    (typeof body.title === "string" && body.title.trim().slice(0, 300)) ||
    new URL(url).hostname;
  const [row] = await db
    .insert(bookmarks)
    .values({ clientId: body.cid, url, title })
    .onConflictDoUpdate({
      target: [bookmarks.clientId, bookmarks.url],
      set: { title },
    })
    .returning();
  return Response.json({ bookmark: row });
}

export async function PATCH(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || !isValidCid(body.cid) || !Number.isInteger(body.id)) return bad();
  const patch: { title?: string; url?: string } = {};
  if (typeof body.title === "string" && body.title.trim()) {
    patch.title = body.title.trim().slice(0, 300);
  }
  if (body.url !== undefined) {
    const url = cleanUrl(body.url);
    if (!url) return bad("網址格式不正確");
    patch.url = url;
  }
  if (Object.keys(patch).length === 0) return bad();
  try {
    const [row] = await db
      .update(bookmarks)
      .set(patch)
      .where(and(eq(bookmarks.id, body.id), eq(bookmarks.clientId, body.cid)))
      .returning();
    return Response.json({ bookmark: row ?? null });
  } catch {
    return bad("這個網址已經在書籤中", 409);
  }
}

export async function DELETE(req: Request) {
  const sp = new URL(req.url).searchParams;
  const cid = sp.get("cid");
  const id = Number(sp.get("id"));
  if (!isValidCid(cid) || !Number.isInteger(id)) return bad();
  await db
    .delete(bookmarks)
    .where(and(eq(bookmarks.id, id), eq(bookmarks.clientId, cid)));
  return Response.json({ ok: true });
}
