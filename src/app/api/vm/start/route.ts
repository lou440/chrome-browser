import { start } from "@/lib/vm";
import { isValidCid } from "@/lib/browser/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
  const cid =
    req.headers.get("x-cid") ?? new URL(req.url).searchParams.get("cid");
  // 預覽環境或代理有時會吃掉自訂標頭,所以 cid 改成可選。
  // 若真的有帶值,仍然驗證格式。
  if (cid && !isValidCid(cid)) {
    return Response.json(
      { error: "工作階段 ID 格式不正確" },
      { status: 400 },
    );
  }
  const st = await start();
  return Response.json(st, { status: st.state === "error" ? 500 : 200 });
}
