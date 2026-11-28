import fs from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { downloads } from "@/db/schema";
import { downloadsDir } from "@/lib/browser/chromium";
import { isValidCid } from "@/lib/browser/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const cid = new URL(req.url).searchParams.get("cid");
  // guid 與 cid 格式相同 (UUID),同時避免路徑穿越
  if (!isValidCid(cid) || !isValidCid(id)) {
    return new Response("Bad request", { status: 400 });
  }
  const [row] = await db
    .select()
    .from(downloads)
    .where(and(eq(downloads.id, id), eq(downloads.clientId, cid)))
    .limit(1);
  if (!row || row.state !== "completed") {
    return new Response("Not found", { status: 404 });
  }
  const file = path.join(downloadsDir(cid), id);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return new Response("檔案已不存在", { status: 404 });
  }
  const stream = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
  const encoded = encodeURIComponent(row.filename);
  const ascii = row.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(stat.size),
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
