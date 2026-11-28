import { getSession } from "@/lib/browser/session";
import { isValidCid } from "@/lib/browser/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function clampInt(v: string | null, min: number, max: number, d: number) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return d;
  return Math.min(max, Math.max(min, n));
}

/**
 * 二進位串流:每則訊息 = [1 byte 類型][4 bytes 長度 (big-endian)][內容]
 * 類型 1 = JSON 事件,類型 2 = Chromium 畫面 (JPEG)
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const cid = url.searchParams.get("cid");
  if (!isValidCid(cid)) {
    return Response.json({ error: "無效的用戶端 ID" }, { status: 400 });
  }
  const w = clampInt(url.searchParams.get("w"), 200, 3840, 1280);
  const h = clampInt(url.searchParams.get("h"), 120, 2400, 720);

  let session;
  try {
    session = await getSession(cid, w, h);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[browser] failed to start session:", err);
    return Response.json(
      { error: `無法啟動 Chromium:${message}` },
      { status: 503 },
    );
  }

  let sub: ReturnType<typeof session.subscribe> | null = null;
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        sub = session.subscribe(controller, w, h);
        req.signal.addEventListener(
          "abort",
          () => {
            if (sub) session.unsubscribe(sub);
            try {
              controller.close();
            } catch {
              // already closed
            }
          },
          { once: true },
        );
      },
      pull() {
        if (sub) session.flush(sub);
      },
      cancel() {
        if (sub) session.unsubscribe(sub);
      },
    },
    { highWaterMark: 1_500_000, size: (chunk) => chunk.byteLength },
  );

  return new Response(stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "no-store, no-transform",
      "Content-Encoding": "identity",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    },
  });
}
