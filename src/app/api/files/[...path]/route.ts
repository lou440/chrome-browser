import { getFile, sniffCharset } from "@/lib/browser/filestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 由伺服器上的 Chromium 讀取使用者開啟的檔案。
 * 路徑為 /api/files/<id>/<檔名>,檔名只是為了讓網址列可讀。
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ path?: string[] }> },
) {
  const { path } = await ctx.params;
  const id = path?.[0] ?? "";
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  ) {
    return new Response("Bad request", { status: 400 });
  }
  const file = getFile(id);
  if (!file) {
    return new Response("檔案已過期,請重新開啟", { status: 404 });
  }
  const charset = sniffCharset(file.buf, file.mime);
  const contentType = `${file.mime || "application/octet-stream"}${charset ? `; charset=${charset}` : ""}`;
  const ascii = file.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(file.name);
  return new Response(new Uint8Array(file.buf), {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(file.buf.length),
      "Content-Disposition": `inline; filename="${ascii}"; filename*=UTF-8''${encoded}`,
      "Cache-Control": "private, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
