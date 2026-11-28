import { stop } from "@/lib/vm";
import { isValidCid } from "@/lib/browser/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const cid =
    req.headers.get("x-cid") ?? new URL(req.url).searchParams.get("cid");
  if (cid && !isValidCid(cid)) {
    return Response.json(
      { error: "工作階段 ID 格式不正確" },
      { status: 400 },
    );
  }
  return Response.json(stop());
}
