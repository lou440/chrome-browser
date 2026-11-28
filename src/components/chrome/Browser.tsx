"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  isValidCid,
  makeCid,
  type DownloadInfo,
  type InternalPage,
} from "@/lib/browser/types";
import { hostOf } from "@/lib/browser/url";
import BookmarksBar, { BookmarkBubble, type Bookmark } from "./BookmarksBar";
import DialogModal from "./DialogModal";
import { ChromeLogo } from "./icons";
import InternalView from "./InternalPages";
import type { MenuItem } from "./Menu";
import TabStrip from "./TabStrip";
import Toolbar from "./Toolbar";
import { tabTitle } from "./ui";
import { useBrowser } from "./useBrowser";
import Viewport from "./Viewport";

const CID_KEY = "chrome_web_cid";
const BAR_KEY = "chrome_web_bookmarks_bar";

function norm(u: string): string {
  try {
    return new URL(u).toString();
  } catch {
    return u;
  }
}

interface LocalDialog {
  kind: "confirm" | "prompt";
  heading: string;
  message: string;
  defaultValue: string;
  okLabel: string;
  resolve: (v: string | boolean | null) => void;
}

export default function Browser() {
  const [cid, setCid] = useState<string | null>(null);

  useEffect(() => {
    let id: string | null = null;
    try {
      id = localStorage.getItem(CID_KEY);
    } catch {
      // localStorage 不可用時使用暫時 ID
    }
    if (!isValidCid(id)) {
      id = makeCid();
      try {
        localStorage.setItem(CID_KEY, id);
      } catch {
        // ignore
      }
    }
    setCid(id);
  }, []);

  if (!cid) return <div className="h-dvh w-screen bg-[#202124]" />;
  return <BrowserShell cid={cid} />;
}

function BrowserShell({ cid }: { cid: string }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const kbdRef = useRef<HTMLTextAreaElement | null>(null);
  const omniRef = useRef<HTMLInputElement | null>(null);
  const focusOmniOnActive = useRef(false);
  const enteredForPage = useRef(false);
  const prevBrowserFs = useRef(false);

  const onDownloadComplete = useCallback(
    (d: DownloadInfo) => {
      // 檔案已由 Chromium 下載到伺服器,這裡把它存到使用者自己的裝置
      const a = document.createElement("a");
      a.href = `/api/browser/downloads/${d.id}?cid=${cid}`;
      a.download = d.filename;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
    },
    [cid],
  );

  const api = useBrowser(cid, { onDownloadComplete });
  const { send, tabs, activeId } = api;
  const active = tabs.find((t) => t.id === activeId);

  /* ───── 書籤 ───── */
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [bubbleId, setBubbleId] = useState<number | null>(null);
  const [showBar, setShowBar] = useState(true);

  useEffect(() => {
    try {
      if (localStorage.getItem(BAR_KEY) === "0") setShowBar(false);
    } catch {
      // ignore
    }
  }, []);

  const loadBookmarks = useCallback(async () => {
    try {
      const res = await fetch(`/api/browser/bookmarks?cid=${cid}`);
      const data = (await res.json()) as { bookmarks: Bookmark[] };
      setBookmarks(data.bookmarks);
    } catch {
      // ignore
    }
  }, [cid]);

  useEffect(() => {
    void loadBookmarks();
  }, [loadBookmarks]);

  const removeBookmark = useCallback(
    async (id: number) => {
      setBookmarks((b) => b.filter((x) => x.id !== id));
      setBubbleId((cur) => (cur === id ? null : cur));
      await fetch(`/api/browser/bookmarks?cid=${cid}&id=${id}`, {
        method: "DELETE",
      }).catch(() => undefined);
    },
    [cid],
  );

  const renameBookmark = useCallback(
    async (id: number, title: string) => {
      const t = title.trim();
      if (!t) return;
      setBookmarks((b) => b.map((x) => (x.id === id ? { ...x, title: t } : x)));
      await fetch("/api/browser/bookmarks", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cid, id, title: t }),
      }).catch(() => undefined);
    },
    [cid],
  );

  const bookmarked = !!active && bookmarks.some((b) => b.url === norm(active.url));

  const star = useCallback(async () => {
    if (!active || active.internal || !/^https?:/i.test(active.url)) return;
    const existing = bookmarks.find((b) => b.url === norm(active.url));
    if (existing) {
      setBubbleId(existing.id);
      return;
    }
    const title = active.title || hostOf(active.url);
    try {
      const res = await fetch("/api/browser/bookmarks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cid, url: active.url, title }),
      });
      if (!res.ok) return;
      const { bookmark } = (await res.json()) as { bookmark: Bookmark };
      setBookmarks((prev) => [...prev.filter((b) => b.id !== bookmark.id), bookmark]);
      setBubbleId(bookmark.id);
    } catch {
      // ignore
    }
  }, [active, bookmarks, cid]);

  /* ───── 本地對話框 (確認 / 輸入) ───── */
  const [local, setLocal] = useState<LocalDialog | null>(null);

  const ask = useCallback(
    (message: string, okLabel = "確定") =>
      new Promise<boolean>((resolve) => {
        setLocal({
          kind: "confirm",
          heading: "Chrome",
          message,
          defaultValue: "",
          okLabel,
          resolve: (v) => resolve(v === true),
        });
      }),
    [],
  );

  const promptText = useCallback(
    (message: string, defaultValue: string) =>
      new Promise<string | null>((resolve) => {
        setLocal({
          kind: "prompt",
          heading: "Chrome",
          message,
          defaultValue,
          okLabel: "確定",
          resolve: (v) => resolve(typeof v === "string" ? v : null),
        });
      }),
    [],
  );

  const onRenameBookmark = useCallback(
    async (b: Bookmark) => {
      const t = await promptText("書籤名稱", b.title);
      if (t) await renameBookmark(b.id, t);
    },
    [promptText, renameBookmark],
  );

  /* ───── 全螢幕 ───── */
  const [browserFs, setBrowserFs] = useState(false);
  const [reveal, setReveal] = useState(false);

  useEffect(() => {
    const h = () => setBrowserFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", h);
    return () => document.removeEventListener("fullscreenchange", h);
  }, []);

  // 網頁 (例如 YouTube) 要求全螢幕 → 瀏覽器也進入真正的全螢幕
  useEffect(() => {
    if (api.pageFullscreen) {
      if (!document.fullscreenElement) {
        enteredForPage.current = true;
        rootRef.current?.requestFullscreen?.().catch(() => {
          enteredForPage.current = false;
        });
      }
    } else if (enteredForPage.current) {
      enteredForPage.current = false;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    }
  }, [api.pageFullscreen]);

  // 使用者按 Esc 離開瀏覽器全螢幕 → 同步結束網頁的全螢幕
  useEffect(() => {
    if (prevBrowserFs.current && !browserFs && api.pageFullscreen) {
      send({ t: "exitFullscreen" });
    }
    prevBrowserFs.current = browserFs;
  }, [browserFs, api.pageFullscreen, send]);

  const toggleFullscreen = useCallback(() => {
    enteredForPage.current = false;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => undefined);
    } else {
      rootRef.current?.requestFullscreen?.().catch(() => undefined);
    }
  }, []);

  const uiHidden = browserFs || api.pageFullscreen;

  /* ───── 動作 ───── */
  const openInternal = useCallback(
    (page: InternalPage) => send({ t: "internal", page }),
    [send],
  );

  const newTab = useCallback(() => {
    focusOmniOnActive.current = true;
    send({ t: "newtab" });
  }, [send]);

  useEffect(() => {
    if (focusOmniOnActive.current) {
      focusOmniOnActive.current = false;
      omniRef.current?.focus();
    }
  }, [activeId]);

  const toggleBar = useCallback(() => {
    setShowBar((v) => {
      try {
        localStorage.setItem(BAR_KEY, v ? "0" : "1");
      } catch {
        // ignore
      }
      return !v;
    });
  }, []);

  const clearBrowsingData = useCallback(async () => {
    const ok = await ask(
      "要清除所有瀏覽紀錄、Cookie、快取和網站資料嗎?你會在所有網站登出。",
      "清除資料",
    );
    if (!ok) return;
    await fetch(`/api/browser/history?cid=${cid}&all=1`, { method: "DELETE" }).catch(
      () => undefined,
    );
    send({ t: "clearData" });
  }, [ask, cid, send]);

  const menuItems: MenuItem[] = [
    { label: "新分頁", shortcut: "Ctrl+T", onClick: newTab },
    { divider: true },
    { label: "歷史記錄", shortcut: "Ctrl+H", icon: "history", onClick: () => openInternal("history") },
    { label: "下載內容", shortcut: "Ctrl+J", icon: "download", onClick: () => openInternal("downloads") },
    { label: "書籤管理員", icon: "star", onClick: () => openInternal("bookmarks") },
    { label: "顯示書籤列", shortcut: "Ctrl+Shift+B", checked: showBar, onClick: toggleBar },
    { divider: true },
    { label: "重新載入", shortcut: "Ctrl+R", icon: "reload", disabled: !active || !!active.internal, onClick: () => send({ t: "reload" }) },
    {
      label: browserFs ? "結束全螢幕" : "全螢幕",
      shortcut: "F11",
      icon: browserFs ? "fullscreenExit" : "fullscreen",
      onClick: toggleFullscreen,
    },
    { divider: true },
    { label: "清除瀏覽資料…", icon: "delete", onClick: () => void clearBrowsingData() },
    { label: "關於 Chromium", icon: "info", onClick: () => openInternal("version") },
  ];

  /* ───── 鍵盤快捷鍵 ───── */
  const live = useRef({
    tabs,
    activeId,
    pageFullscreen: api.pageFullscreen,
    blocked: false,
  });
  useEffect(() => {
    live.current = {
      tabs,
      activeId,
      pageFullscreen: api.pageFullscreen,
      blocked: !!api.dialog || !!local,
    };
  });

  const actionsRef = useRef({ newTab, star, toggleFullscreen, toggleBar, openInternal });
  useEffect(() => {
    actionsRef.current = { newTab, star, toggleFullscreen, toggleBar, openInternal };
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = live.current;
      const a = actionsRef.current;
      if (s.blocked) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const idx = s.tabs.findIndex((t) => t.id === s.activeId);
      const go = (i: number) => {
        const t = s.tabs[(i + s.tabs.length) % s.tabs.length];
        if (t) send({ t: "activate", id: t.id });
      };
      let handled = true;

      if (ctrl && !e.altKey) {
        if (!e.shiftKey && k === "l") omniRef.current?.focus();
        else if (!e.shiftKey && k === "t") a.newTab();
        else if (!e.shiftKey && k === "w") {
          if (s.activeId) send({ t: "close", id: s.activeId });
        } else if (k === "r") send({ t: "reload", hard: e.shiftKey });
        else if (!e.shiftKey && k === "d") void a.star();
        else if (!e.shiftKey && k === "h") a.openInternal("history");
        else if (!e.shiftKey && k === "j") a.openInternal("downloads");
        else if (e.shiftKey && k === "b") a.toggleBar();
        else if (k === "tab") go(idx + (e.shiftKey ? -1 : 1));
        else if (!e.shiftKey && k === "pagedown") go(idx + 1);
        else if (!e.shiftKey && k === "pageup") go(idx - 1);
        else if (!e.shiftKey && /^[1-9]$/.test(k)) {
          const n = Number(k);
          go(n === 9 ? s.tabs.length - 1 : n - 1);
        } else handled = false;
      } else if (e.altKey && !ctrl) {
        if (e.key === "ArrowLeft") send({ t: "back" });
        else if (e.key === "ArrowRight") send({ t: "forward" });
        else if (k === "d") omniRef.current?.focus();
        else handled = false;
      } else if (e.key === "F5") send({ t: "reload", hard: e.shiftKey });
      else if (e.key === "F11") a.toggleFullscreen();
      else if (e.key === "F6") omniRef.current?.focus();
      else if (e.key === "Escape" && s.pageFullscreen) {
        send({ t: "exitFullscreen" });
      } else handled = false;

      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [send]);

  /* ───── 其他 ───── */
  useEffect(() => {
    document.title = active ? `${tabTitle(active)} - Chrome` : "Chrome";
  }, [active]);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!api.toast) return;
    setToastMsg(api.toast.message);
    const t = setTimeout(() => setToastMsg(null), 3500);
    return () => clearTimeout(t);
  }, [api.toast]);

  const bubbleBm = bubbleId !== null ? bookmarks.find((b) => b.id === bubbleId) : undefined;

  const inputEnabled =
    api.status === "open" && !!active && !active.internal && !api.dialog && !local;

  const common = useMemo(
    () => ({
      cid,
      send,
      bookmarks,
      downloads: api.downloads,
      info: api.info,
      onRemoveBookmark: (id: number) => void removeBookmark(id),
      onRenameBookmark: (b: Bookmark) => void onRenameBookmark(b),
      ask,
    }),
    [cid, send, bookmarks, api.downloads, api.info, removeBookmark, onRenameBookmark, ask],
  );

  return (
    <div
      ref={rootRef}
      className="relative flex h-dvh w-screen select-none flex-col overflow-hidden bg-[#202124] text-[#e8eaed]"
    >
      <div
        className={
          uiHidden
            ? `absolute left-0 right-0 top-0 z-50 shadow-xl transition-transform duration-150 ${
                reveal ? "translate-y-0" : "-translate-y-full"
              }`
            : "shrink-0"
        }
        onMouseLeave={() => setReveal(false)}
      >
        <TabStrip tabs={tabs} activeId={activeId} send={send} />
        <Toolbar
          cid={cid}
          tab={active}
          send={send}
          inputRef={omniRef}
          onSubmitted={() => setTimeout(() => kbdRef.current?.focus(), 0)}
          bookmarked={bookmarked}
          onStar={() => void star()}
          bubble={
            bubbleBm && (
              <BookmarkBubble
                key={bubbleBm.id}
                bookmark={bubbleBm}
                onClose={() => setBubbleId(null)}
                onRemove={() => void removeBookmark(bubbleBm.id)}
                onDone={(title) => {
                  void renameBookmark(bubbleBm.id, title);
                  setBubbleId(null);
                }}
              />
            )
          }
          downloads={api.downloads}
          menuItems={menuItems}
          onOpenDownloadsPage={() => openInternal("downloads")}
        />
        {showBar && (
          <BookmarksBar
            cid={cid}
            bookmarks={bookmarks}
            send={send}
            onRemove={(id) => void removeBookmark(id)}
            onRename={(b) => void onRenameBookmark(b)}
            onManage={() => openInternal("bookmarks")}
          />
        )}
      </div>
      {uiHidden && !api.pageFullscreen && (
        <div
          className="absolute left-0 right-0 top-0 z-40 h-1.5"
          onMouseEnter={() => setReveal(true)}
        />
      )}

      <Viewport
        canvasRef={api.canvasRef}
        kbdRef={kbdRef}
        sizeRef={api.sizeRef}
        loading={!!active?.loading}
        inputEnabled={inputEnabled}
        send={send}
        onResize={api.setViewportSize}
      >
        {active?.internal && <InternalView page={active.internal} {...common} />}

        {api.dialog && (
          <DialogModal
            kind={api.dialog.kind}
            heading={`${api.dialog.origin || "此網頁"} 顯示`}
            message={api.dialog.message}
            defaultValue={api.dialog.defaultValue}
            onAccept={(text) => send({ t: "dialog", accept: true, text })}
            onDismiss={() => send({ t: "dialog", accept: false })}
          />
        )}
        {local && (
          <DialogModal
            kind={local.kind}
            heading={local.heading}
            message={local.message}
            defaultValue={local.defaultValue}
            okLabel={local.okLabel}
            onAccept={(text) => {
              local.resolve(local.kind === "prompt" ? (text ?? "") : true);
              setLocal(null);
            }}
            onDismiss={() => {
              local.resolve(local.kind === "prompt" ? null : false);
              setLocal(null);
            }}
          />
        )}

        {api.status !== "open" && tabs.length === 0 && (
          <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-[#202124] text-center">
            <ChromeLogo size={64} />
            {api.status === "error" ? (
              <>
                <div className="max-w-[460px] px-6 text-[15px] text-[#f28b82]">
                  {api.error ?? "連線失敗"}
                </div>
                <button
                  className="rounded-full bg-[#8ab4f8] px-5 py-2 text-[13px] font-medium text-[#202124] hover:bg-[#aecbfa]"
                  onClick={api.retry}
                >
                  重試
                </button>
              </>
            ) : (
              <>
                <div className="cb-spinner cb-spinner-lg" />
                <div className="text-[15px]">正在啟動 Chromium 引擎…</div>
                <div className="text-[12px] text-[#9aa0a6]">
                  第一次啟動需要準備瀏覽器與字型,請稍候幾秒鐘
                </div>
              </>
            )}
          </div>
        )}
        {api.status !== "open" && tabs.length > 0 && (
          <div className="absolute left-1/2 top-3 z-50 -translate-x-1/2 rounded-full bg-[#3c4043] px-4 py-2 text-[13px] shadow-lg">
            連線中斷,正在重新連線…
          </div>
        )}
      </Viewport>

      {toastMsg && (
        <div className="pointer-events-none absolute bottom-6 left-1/2 z-[120] max-w-[80%] -translate-x-1/2 truncate rounded-lg bg-[#e8eaed] px-4 py-2.5 text-[13px] text-[#202124] shadow-xl">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
