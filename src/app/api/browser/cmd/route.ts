import { peekSession } from "@/lib/browser/session";
import { isValidCid } from "@/lib/browser/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: { cid?: unknown; cmds?: unknown } | null = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  if (!body || !isValidCid(body.cid) || !Array.isArray(body.cmds)) {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  const session = peekSession(body.cid);
  if (!session) {
    return Response.json({ error: "no-session" }, { status: 409 });
  }
  session.enqueue(body.cmds.slice(0, 300));
  return Response.json({ ok: true });
}
