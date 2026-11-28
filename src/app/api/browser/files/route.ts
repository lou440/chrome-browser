import { MAX_FILE_BYTES, mimeFor, putFile } from "@/lib/browser/filestore";
import { isValidCid } from "@/lib/browser/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const g = globalThis as unknown as { __cbLoopbackPort?: number };

/**
 * 找出本機 Chromium 實際連得到的伺服器連接埠。
 * 不能只看 PORT 環境變數 (用 `next start -p` 啟動時不會設定),
 * 所以實際對每個候選埠發 HEAD 請求驗證,成功的那個會被記住。
 */
async function resolveLoopbackOrigin(fileId: string): Promise<string> {
  const seen = new Set<number>();
  const candidates: number[] = [];
  const push = (v: unknown) => {
    const n = Math.round(Number(v));
    if (Number.isFinite(n) && n > 0 && n < 65_536 && !seen.has(n)) {
      seen.add(n);
      candidates.push(n);
    }
  };
  // 已驗證過的埠最優先
  push(g.__cbLoopbackPort);
  push(process.env.APP_PORT);
  push(process.env.PORT);
  for (const p of [3000, 3001, 8080, 4000]) push(p);

  let fallback = candidates[0] ?? 3000;
  for (const port of candidates) {
    const origin = `http://127.0.0.1:${port}`;
    try {
      const res = await fetch(`${origin}/api/files/${fileId}`, {
        method: "HEAD",
        signal: AbortSignal.timeout(1500),
        headers: { Connection: "close" },
      });
      if (res.ok) {
        g.__cbLoopbackPort = port;
        return origin;
      }
      if (res.status < 500) fallback = port;
    } catch {
      // 沒有服務在這個埠上,換下一個
    }
  }
  return `http://127.0.0.1:${fallback}`;
}

/**
 * 接收使用者從「開啟檔案」選取的檔案,暫存在記憶體中,
 * 回傳一個只有本機 Chromium 拿得到的網址,讓真正的 Chromium 去渲染它。
 */
export async function POST(req: Request) {
  const cid = req.headers.get("x-cid");
  if (!isValidCid(cid)) {
    return Response.json(
      { error: "無效的工作階段,請重新整理頁面再試" },
      { status: 400 },
    );
  }
  const rawName = req.headers.get("x-file-name") || "file.txt";
  let name = "file.txt";
  try {
    name = decodeURIComponent(rawName);
  } catch {
    name = rawName;
  }
  name = name.replace(/[\\/]/g, "_").slice(0, 200) || "file.txt";
  const mime = mimeFor(
    name,
    req.headers.get("content-type") || "application/octet-stream",
  ).slice(0, 100);

  let buf: Buffer;
  try {
    buf = Buffer.from(await req.arrayBuffer());
  } catch {
    return Response.json({ error: "無法讀取檔案" }, { status: 400 });
  }
  if (buf.length === 0) {
    return Response.json({ error: "這個檔案是空的" }, { status: 400 });
  }
  if (buf.length > MAX_FILE_BYTES) {
    return Response.json(
      { error: "檔案超過 6MB,無法在瀏覽器中開啟" },
      { status: 413 },
    );
  }

  const id = putFile(name, mime, buf);
  const origin = await resolveLoopbackOrigin(id);
  // 把檔名放進路徑,網址列上看得懂,也方便使用者分辨開了哪個檔案
  const url = `${origin}/api/files/${id}/${encodeURIComponent(name)}`;
  return Response.json({ url, name, size: buf.length });
}
