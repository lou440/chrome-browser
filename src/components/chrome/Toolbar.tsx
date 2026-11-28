"use client";

import { useState, type ReactNode, type RefObject } from "react";
import type { Cmd, DownloadInfo, TabInfo } from "@/lib/browser/types";
import { Icon } from "./icons";
import { PopupMenu, type MenuItem } from "./Menu";
import Omnibox from "./Omnibox";
import { formatBytes } from "./ui";

function IconButton({
  label,
  disabled,
  onClick,
  children,
  active,
}: {
  label: string;
  disabled?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <button
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-white/10 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent ${
        active ? "text-[#8ab4f8]" : "text-[#bdc1c6]"
      }`}
    >
      {children}
    </button>
  );
}

export default function Toolbar({
  cid,
  tab,
  send,
  inputRef,
  onSubmitted,
  bookmarked,
  onStar,
  bubble,
  downloads,
  menuItems,
  onOpenDownloadsPage,
}: {
  cid: string;
  tab: TabInfo | undefined;
  send: (cmd: Cmd) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  onSubmitted: () => void;
  bookmarked: boolean;
  onStar: () => void;
  bubble: ReactNode;
  downloads: DownloadInfo[];
  menuItems: MenuItem[];
  onOpenDownloadsPage: () => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [dlPos, setDlPos] = useState<{ x: number; y: number } | null>(null);

  const canStar = !!tab && !tab.internal && /^https?:/i.test(tab.url);
  const downloading = downloads.some((d) => d.state === "inProgress");

  return (
    <div className="flex h-[40px] shrink-0 items-center gap-0.5 bg-[#35363a] px-2">
      <IconButton
        label="返回 (Alt+←)"
        disabled={!tab?.canGoBack}
        onClick={() => send({ t: "back" })}
      >
        <Icon name="back" size={20} />
      </IconButton>
      <IconButton
        label="前往下一頁 (Alt+→)"
        disabled={!tab?.canGoForward}
        onClick={() => send({ t: "forward" })}
      >
        <Icon name="forward" size={20} />
      </IconButton>
      {tab?.loading ? (
        <IconButton label="停止載入 (Esc)" onClick={() => send({ t: "stop" })}>
          <Icon name="close" size={20} />
        </IconButton>
      ) : (
        <IconButton
          label="重新載入 (Ctrl+R)"
          disabled={!tab || !!tab.internal || tab.url === "about:blank"}
          onClick={(e) => send({ t: "reload", hard: e.shiftKey })}
        >
          <Icon name="reload" size={20} />
        </IconButton>
      )}
      <IconButton
        label="首頁"
        onClick={() => send({ t: "nav", input: "https://www.google.com" })}
      >
        <Icon name="home" size={20} />
      </IconButton>

      <div className="mx-1 min-w-0 flex-1">
        <Omnibox
          cid={cid}
          tab={tab}
          send={send}
          inputRef={inputRef}
          onSubmitted={onSubmitted}
          rightSlot={
            <div className="relative shrink-0">
              <button
                aria-label={bookmarked ? "編輯書籤" : "將這個網頁加入書籤 (Ctrl+D)"}
                title={bookmarked ? "編輯書籤" : "將這個網頁加入書籤 (Ctrl+D)"}
                disabled={!canStar}
                onClick={onStar}
                className={`flex h-[26px] w-[26px] items-center justify-center rounded-full hover:bg-white/10 disabled:opacity-0 ${
                  bookmarked ? "text-[#8ab4f8]" : "text-[#bdc1c6]"
                }`}
              >
                <Icon name={bookmarked ? "star" : "starOutline"} size={18} />
              </button>
              {bubble}
            </div>
          }
        />
      </div>

      {downloads.length > 0 && (
        <IconButton
          label="下載內容"
          active={downloading}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setDlPos({ x: r.right, y: r.bottom + 6 });
          }}
        >
          <span className={downloading ? "animate-pulse" : ""}>
            <Icon name="download" size={20} />
          </span>
        </IconButton>
      )}
      <button
        aria-label="登入 Google 帳號"
        title="點擊以登入 Google 帳號"
        className="mx-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#5f6368] text-[#e8eaed] transition-all hover:bg-[#8ab4f8] hover:ring-2 hover:ring-[#8ab4f8]/50 active:scale-90"
        onClick={() => {
          send({ t: "nav", input: "https://accounts.google.com" });
          onSubmitted();
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
        </svg>
      </button>
      <IconButton
        label="自訂及控制 Chrome"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.right, y: r.bottom + 6 });
        }}
      >
        <Icon name="more" size={20} />
      </IconButton>

      {menu && (
        <PopupMenu
          x={menu.x}
          y={menu.y}
          alignRight
          items={menuItems}
          onClose={() => setMenu(null)}
          width={280}
        />
      )}
      {dlPos && (
        <DownloadsPopup
          cid={cid}
          x={dlPos.x}
          y={dlPos.y}
          downloads={downloads}
          send={send}
          onClose={() => setDlPos(null)}
          onShowAll={() => {
            setDlPos(null);
            onOpenDownloadsPage();
          }}
        />
      )}
    </div>
  );
}

function DownloadsPopup({
  cid,
  x,
  y,
  downloads,
  send,
  onClose,
  onShowAll,
}: {
  cid: string;
  x: number;
  y: number;
  downloads: DownloadInfo[];
  send: (cmd: Cmd) => void;
  onClose: () => void;
  onShowAll: () => void;
}) {
  const width = 340;
  const left = Math.max(8, Math.min(x - width, window.innerWidth - width - 8));
  return (
    <>
      <div className="fixed inset-0 z-[99]" onMouseDown={onClose} />
      <div
        className="fixed z-[100] rounded-lg border border-white/10 bg-[#292a2d] py-2 text-[13px] text-[#e8eaed] shadow-[0_4px_16px_rgba(0,0,0,0.5)]"
        style={{ left, top: y, width }}
      >
        {downloads.slice(0, 5).map((d) => {
          const pct =
            d.totalBytes > 0
              ? Math.min(100, (d.receivedBytes / d.totalBytes) * 100)
              : 0;
          return (
            <div key={d.id} className="flex items-center gap-3 px-4 py-2">
              <Icon name="file" size={24} className="shrink-0 text-[#8ab4f8]" />
              <div className="min-w-0 flex-1">
                <div className="truncate">{d.filename}</div>
                {d.state === "inProgress" ? (
                  <>
                    <div className="mt-1 h-1 overflow-hidden rounded bg-white/10">
                      <div
                        className="h-full bg-[#8ab4f8]"
                        style={{ width: `${pct || 8}%` }}
                      />
                    </div>
                    <div className="mt-0.5 text-[12px] text-[#9aa0a6]">
                      {formatBytes(d.receivedBytes)}
                      {d.totalBytes > 0 ? ` / ${formatBytes(d.totalBytes)}` : ""}
                    </div>
                  </>
                ) : (
                  <div className="text-[12px] text-[#9aa0a6]">
                    {d.state === "completed"
                      ? `已完成 · ${formatBytes(d.totalBytes || d.receivedBytes)}`
                      : "已取消"}
                  </div>
                )}
              </div>
              {d.state === "completed" && (
                <a
                  href={`/api/browser/downloads/${d.id}?cid=${cid}`}
                  download={d.filename}
                  className="rounded px-2 py-1 text-[12px] text-[#8ab4f8] hover:bg-white/10"
                >
                  儲存
                </a>
              )}
              {d.state === "inProgress" && (
                <button
                  className="rounded px-2 py-1 text-[12px] text-[#8ab4f8] hover:bg-white/10"
                  onClick={() => send({ t: "dlCancel", id: d.id })}
                >
                  取消
                </button>
              )}
            </div>
          );
        })}
        <div className="mt-1 border-t border-white/10 px-4 pt-2">
          <button
            className="text-[13px] text-[#8ab4f8] hover:underline"
            onClick={onShowAll}
          >
            顯示全部
          </button>
        </div>
      </div>
    </>
  );
}
