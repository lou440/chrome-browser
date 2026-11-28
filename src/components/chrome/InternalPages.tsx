"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Cmd, DownloadInfo, InternalPage } from "@/lib/browser/types";
import { hostOf } from "@/lib/browser/url";
import type { Bookmark } from "./BookmarksBar";
import { ChromeLogo, GoogleWordmark, Icon } from "./icons";
import { Favicon, formatBytes } from "./ui";

interface Common {
  cid: string;
  send: (cmd: Cmd) => void;
  bookmarks: Bookmark[];
  downloads: DownloadInfo[];
  info: { version: string; userAgent: string };
  onRemoveBookmark: (id: number) => void;
  onRenameBookmark: (b: Bookmark) => void;
  ask: (message: string, okLabel?: string) => Promise<boolean>;
}

interface HistoryRow {
  id: number;
  url: string;
  title: string;
  visitedAt: string;
}

const DEFAULT_SHORTCUTS = [
  { title: "Google", url: "https://www.google.com/" },
  { title: "YouTube", url: "https://www.youtube.com/" },
  { title: "Roblox", url: "https://www.roblox.com/" },
  { title: "Wikipedia", url: "https://zh.wikipedia.org/" },
  { title: "GitHub", url: "https://github.com/" },
  { title: "Facebook", url: "https://www.facebook.com/" },
];

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-10 overflow-auto bg-[#202124] text-[#e8eaed]">
      {children}
    </div>
  );
}

function Header({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="sticky top-0 z-10 flex h-16 items-center gap-6 bg-[#35363a] px-8 shadow-md">
      <h1 className="text-[20px] font-normal">{title}</h1>
      <div className="flex min-w-0 flex-1 justify-center">{children}</div>
    </div>
  );
}

function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="flex h-10 w-full max-w-[680px] items-center gap-3 rounded-full bg-[#202124] px-4">
      <Icon name="search" size={18} className="text-[#9aa0a6]" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-full min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[#9aa0a6]"
      />
    </div>
  );
}

/* ───────────── 新分頁 ───────────── */

function NewTabPage({ cid, send, bookmarks }: Common) {
  const [query, setQuery] = useState("");
  const [visited, setVisited] = useState<{ title: string; url: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/browser/history?cid=${cid}&limit=300`)
      .then((r) => r.json())
      .then((d: { history: HistoryRow[] }) => {
        if (cancelled) return;
        const counts = new Map<string, { n: number; title: string; url: string }>();
        for (const h of d.history) {
          const host = hostOf(h.url);
          if (!host) continue;
          const cur = counts.get(host);
          if (cur) cur.n++;
          else
            counts.set(host, {
              n: 1,
              title: h.title || host,
              url: new URL(h.url).origin + "/",
            });
        }
        setVisited(
          [...counts.values()]
            .sort((a, b) => b.n - a.n)
            .slice(0, 10)
            .map(({ title, url }) => ({ title, url })),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [cid]);

  const tiles = useMemo(() => {
    const out: { title: string; url: string }[] = [];
    const seen = new Set<string>();
    const add = (t: { title: string; url: string }) => {
      const host = hostOf(t.url);
      if (!host || seen.has(host) || out.length >= 10) return;
      seen.add(host);
      out.push(t);
    };
    bookmarks.forEach(add);
    visited.forEach(add);
    DEFAULT_SHORTCUTS.forEach(add);
    return out;
  }, [bookmarks, visited]);

  return (
    <Page>
      <div className="flex min-h-full flex-col items-center px-6 pt-[12vh]">
        <GoogleWordmark className="mb-7 select-none text-[88px] font-medium leading-none tracking-tight" />
        <form
          className="flex h-[46px] w-full max-w-[584px] items-center gap-3 rounded-full bg-[#303134] px-5 shadow-[0_1px_6px_rgba(0,0,0,0.4)] focus-within:bg-[#3c4043]"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) send({ t: "nav", input: query });
          }}
        >
          <Icon name="search" size={20} className="text-[#9aa0a6]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="在 Google 搜尋,或輸入網址"
            className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-[#9aa0a6]"
          />
        </form>
        <div className="mt-10 grid max-w-[640px] grid-cols-5 gap-x-2 gap-y-4">
          {tiles.map((t) => (
            <button
              key={t.url}
              title={t.url}
              onClick={() => send({ t: "nav", input: t.url })}
              className="flex w-[112px] flex-col items-center gap-2 rounded-lg px-1 py-3 hover:bg-white/10"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#3c4043]">
                <Favicon url={t.url} size={26} />
              </span>
              <span className="w-full truncate text-center text-[12px] text-[#e8eaed]">
                {t.title}
              </span>
            </button>
          ))}
        </div>
      </div>
    </Page>
  );
}

/* ───────────── 歷史記錄 ───────────── */

function dayLabel(d: Date): string {
  const today = new Date();
  const start = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86_400_000);
  const base = d.toLocaleDateString("zh-TW", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
  if (diff === 0) return `今天 - ${base}`;
  if (diff === 1) return `昨天 - ${base}`;
  return base;
}

function HistoryPage({ cid, send, ask }: Common) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<HistoryRow[] | null>(null);

  const load = useCallback(
    async (query: string) => {
      try {
        const res = await fetch(
          `/api/browser/history?cid=${cid}&limit=300&q=${encodeURIComponent(query)}`,
        );
        const data = (await res.json()) as { history: HistoryRow[] };
        setRows(data.history);
      } catch {
        setRows([]);
      }
    },
    [cid],
  );

  useEffect(() => {
    const t = setTimeout(() => void load(q), q ? 200 : 0);
    return () => clearTimeout(t);
  }, [q, load]);

  const groups = useMemo(() => {
    const map = new Map<string, HistoryRow[]>();
    for (const r of rows ?? []) {
      const label = dayLabel(new Date(r.visitedAt));
      const list = map.get(label) ?? [];
      list.push(r);
      map.set(label, list);
    }
    return [...map.entries()];
  }, [rows]);

  const remove = async (id: number) => {
    setRows((r) => (r ?? []).filter((x) => x.id !== id));
    await fetch(`/api/browser/history?cid=${cid}&id=${id}`, { method: "DELETE" });
  };

  const clearAll = async () => {
    if (!(await ask("要清除所有瀏覽紀錄嗎?此動作無法復原。", "清除"))) return;
    await fetch(`/api/browser/history?cid=${cid}&all=1`, { method: "DELETE" });
    setRows([]);
  };

  return (
    <Page>
      <Header title="歷史記錄">
        <SearchField value={q} onChange={setQ} placeholder="搜尋歷史記錄" />
      </Header>
      <div className="mx-auto max-w-[900px] px-6 py-6">
        <div className="mb-4 flex justify-end">
          <button
            onClick={clearAll}
            className="rounded-full px-4 py-1.5 text-[13px] text-[#8ab4f8] hover:bg-white/10"
          >
            清除所有紀錄
          </button>
        </div>
        {rows === null && <p className="text-[#9aa0a6]">載入中…</p>}
        {rows !== null && rows.length === 0 && (
          <p className="py-16 text-center text-[#9aa0a6]">
            {q ? "找不到符合的項目" : "沒有瀏覽紀錄"}
          </p>
        )}
        {groups.map(([label, list]) => (
          <section key={label} className="mb-6 overflow-hidden rounded-xl bg-[#292a2d]">
            <h2 className="border-b border-white/10 px-5 py-3 text-[13px] font-medium text-[#bdc1c6]">
              {label}
            </h2>
            {list.map((r) => (
              <div
                key={r.id}
                className="group flex h-11 items-center gap-4 px-5 hover:bg-white/5"
              >
                <span className="w-12 shrink-0 text-[12px] text-[#9aa0a6]">
                  {new Date(r.visitedAt).toLocaleTimeString("zh-TW", {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  })}
                </span>
                <Favicon url={r.url} />
                <button
                  className="min-w-0 max-w-[55%] truncate text-left text-[13px] hover:underline"
                  onClick={() => send({ t: "nav", input: r.url })}
                >
                  {r.title || r.url}
                </button>
                <span className="min-w-0 flex-1 truncate text-[12px] text-[#9aa0a6]">
                  {hostOf(r.url)}
                </span>
                <button
                  aria-label="移除這個項目"
                  className="hidden h-7 w-7 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/10 group-hover:flex"
                  onClick={() => void remove(r.id)}
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Page>
  );
}

/* ───────────── 書籤管理員 ───────────── */

function BookmarksPage({
  send,
  bookmarks,
  onRemoveBookmark,
  onRenameBookmark,
}: Common) {
  const [q, setQ] = useState("");
  const list = bookmarks.filter(
    (b) =>
      !q ||
      b.title.toLowerCase().includes(q.toLowerCase()) ||
      b.url.toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <Page>
      <Header title="書籤">
        <SearchField value={q} onChange={setQ} placeholder="搜尋書籤" />
      </Header>
      <div className="mx-auto max-w-[900px] px-6 py-6">
        {list.length === 0 ? (
          <p className="py-16 text-center text-[#9aa0a6]">
            {bookmarks.length === 0
              ? "還沒有書籤。開啟網頁後按網址列的星號即可加入。"
              : "找不到符合的書籤"}
          </p>
        ) : (
          <div className="overflow-hidden rounded-xl bg-[#292a2d]">
            {list.map((b) => (
              <div
                key={b.id}
                className="group flex h-12 items-center gap-4 px-5 hover:bg-white/5"
              >
                <Favicon url={b.url} />
                <button
                  className="min-w-0 max-w-[45%] truncate text-left text-[13px] hover:underline"
                  onClick={() => send({ t: "nav", input: b.url })}
                >
                  {b.title}
                </button>
                <span className="min-w-0 flex-1 truncate text-[12px] text-[#9aa0a6]">
                  {b.url}
                </span>
                <button
                  aria-label="重新命名"
                  className="hidden h-8 w-8 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/10 group-hover:flex"
                  onClick={() => onRenameBookmark(b)}
                >
                  <Icon name="edit" size={16} />
                </button>
                <button
                  aria-label="刪除"
                  className="hidden h-8 w-8 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/10 group-hover:flex"
                  onClick={() => onRemoveBookmark(b.id)}
                >
                  <Icon name="delete" size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Page>
  );
}

/* ───────────── 下載內容 ───────────── */

function DownloadsPage({ cid, send, downloads }: Common) {
  return (
    <Page>
      <Header title="下載內容" />
      <div className="mx-auto max-w-[900px] px-6 py-6">
        <div className="mb-4 flex justify-end">
          <button
            onClick={() => send({ t: "dlClear" })}
            className="rounded-full px-4 py-1.5 text-[13px] text-[#8ab4f8] hover:bg-white/10"
          >
            全部清除
          </button>
        </div>
        {downloads.length === 0 ? (
          <p className="py-16 text-center text-[#9aa0a6]">
            尚未下載任何檔案。點選網站上的下載連結,檔案會由 Chromium 下載後傳送到你的裝置。
          </p>
        ) : (
          <div className="overflow-hidden rounded-xl bg-[#292a2d]">
            {downloads.map((d) => {
              const pct =
                d.totalBytes > 0
                  ? Math.min(100, (d.receivedBytes / d.totalBytes) * 100)
                  : 0;
              return (
                <div
                  key={d.id}
                  className="flex items-center gap-4 border-b border-white/5 px-5 py-3 last:border-b-0"
                >
                  <Icon name="file" size={28} className="shrink-0 text-[#8ab4f8]" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px]">{d.filename}</div>
                    <div className="truncate text-[12px] text-[#9aa0a6]">
                      {hostOf(d.url)}
                    </div>
                    {d.state === "inProgress" ? (
                      <div className="mt-1.5">
                        <div className="h-1 overflow-hidden rounded bg-white/10">
                          <div
                            className="h-full bg-[#8ab4f8] transition-[width]"
                            style={{ width: `${pct || 8}%` }}
                          />
                        </div>
                        <div className="mt-1 text-[12px] text-[#9aa0a6]">
                          {formatBytes(d.receivedBytes)}
                          {d.totalBytes > 0 ? ` / ${formatBytes(d.totalBytes)}` : ""}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-0.5 text-[12px] text-[#9aa0a6]">
                        {d.state === "completed"
                          ? formatBytes(d.totalBytes || d.receivedBytes)
                          : "已取消"}
                      </div>
                    )}
                  </div>
                  {d.state === "completed" && (
                    <a
                      href={`/api/browser/downloads/${d.id}?cid=${cid}`}
                      download={d.filename}
                      className="rounded-full px-3 py-1.5 text-[13px] text-[#8ab4f8] hover:bg-white/10"
                    >
                      儲存到裝置
                    </a>
                  )}
                  {d.state === "inProgress" && (
                    <button
                      className="rounded-full px-3 py-1.5 text-[13px] text-[#8ab4f8] hover:bg-white/10"
                      onClick={() => send({ t: "dlCancel", id: d.id })}
                    >
                      取消
                    </button>
                  )}
                  {d.state !== "inProgress" && (
                    <button
                      aria-label="移除"
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/10"
                      onClick={() => send({ t: "dlRemove", id: d.id })}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Page>
  );
}

/* ───────────── 關於 ───────────── */

function VersionPage({ info }: Common) {
  const rows: [string, string][] = [
    ["瀏覽器引擎", info.version || "Chromium"],
    ["渲染 / 腳本", "Blink + V8 (真正的 Chromium,在伺服器端執行)"],
    ["User-Agent", info.userAgent],
    ["Cookie / localStorage", "存放在你專屬的 Chromium 設定檔,關閉後仍會保留"],
    ["瀏覽紀錄 / 書籤 / 下載", "儲存在 PostgreSQL 資料庫"],
  ];
  return (
    <Page>
      <Header title="關於 Chromium" />
      <div className="mx-auto max-w-[760px] px-6 py-10">
        <div className="mb-8 flex items-center gap-5">
          <ChromeLogo size={72} />
          <div>
            <div className="text-[26px]">Chrome 網頁版</div>
            <div className="text-[14px] text-[#9aa0a6]">{info.version}</div>
          </div>
        </div>
        <div className="overflow-hidden rounded-xl bg-[#292a2d]">
          {rows.map(([k, v]) => (
            <div
              key={k}
              className="flex gap-6 border-b border-white/5 px-5 py-3 text-[13px] last:border-b-0"
            >
              <div className="w-[160px] shrink-0 text-[#9aa0a6]">{k}</div>
              <div className="min-w-0 flex-1 break-words">{v}</div>
            </div>
          ))}
        </div>
      </div>
    </Page>
  );
}

export default function InternalView({
  page,
  ...common
}: Common & { page: InternalPage }) {
  switch (page) {
    case "newtab":
      return <NewTabPage {...common} />;
    case "history":
      return <HistoryPage {...common} />;
    case "bookmarks":
      return <BookmarksPage {...common} />;
    case "downloads":
      return <DownloadsPage {...common} />;
    case "version":
      return <VersionPage {...common} />;
  }
}
