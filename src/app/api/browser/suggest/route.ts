import { and, desc, eq, ilike, or } from "drizzle-orm";
import { db } from "@/db";
import { bookmarks, history } from "@/db/schema";
import { isValidCid } from "@/lib/browser/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Suggestion {
  type: "search" | "history" | "bookmark";
  text: string;
  title?: string;
  url?: string;
}

async function googleSuggest(q: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://suggestqueries.google.com/complete/search?client=firefox&hl=zh-TW&q=${encodeURIComponent(q)}`,
      { signal: AbortSignal.timeout(1500) },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    if (Array.isArray(data) && Array.isArray(data[1])) {
      return (data[1] as unknown[])
        .filter((x): x is string => typeof x === "string")
        .slice(0, 6);
    }
  } catch {
    // 搜尋建議失敗時只顯示本機結果
  }
  return [];
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const cid = sp.get("cid");
  const q = (sp.get("q") ?? "").trim().slice(0, 200);
  if (!isValidCid(cid)) {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  if (!q) return Response.json({ items: [] });

  const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const [bms, hist, remote] = await Promise.all([
    db
      .select()
      .from(bookmarks)
      .where(
        and(
          eq(bookmarks.clientId, cid),
          or(ilike(bookmarks.title, like), ilike(bookmarks.url, like)),
        ),
      )
      .limit(3),
    db
      .select()
      .from(history)
      .where(
        and(
          eq(history.clientId, cid),
          or(ilike(history.title, like), ilike(history.url, like)),
        ),
      )
      .orderBy(desc(history.visitedAt))
      .limit(30),
    googleSuggest(q),
  ]);

  const items: Suggestion[] = [];
  const seen = new Set<string>();
  for (const b of bms) {
    seen.add(b.url);
    items.push({ type: "bookmark", text: b.url, title: b.title, url: b.url });
  }
  let histCount = 0;
  for (const h of hist) {
    if (seen.has(h.url) || histCount >= 4) continue;
    seen.add(h.url);
    histCount++;
    items.push({ type: "history", text: h.url, title: h.title, url: h.url });
  }
  for (const s of remote) {
    if (s.toLowerCase() === q.toLowerCase()) continue;
    items.push({ type: "search", text: s });
  }
  return Response.json({ items: items.slice(0, 10) });
}
