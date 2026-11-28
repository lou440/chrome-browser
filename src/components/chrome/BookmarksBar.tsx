"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Cmd } from "@/lib/browser/types";
import { hostOf } from "@/lib/browser/url";
import FileOpener from "./FileOpener";
import VmDesktop from "./VmDesktop";
import { Icon } from "./icons";
import { PopupMenu } from "./Menu";
import { Favicon } from "./ui";

export interface Bookmark {
  id: number;
  title: string;
  url: string;
}

export default function BookmarksBar({
  cid,
  bookmarks,
  send,
  onRemove,
  onRename,
  onManage,
}: {
  cid: string;
  bookmarks: Bookmark[];
  send: (cmd: Cmd) => void;
  onRemove: (id: number) => void;
  onRename: (b: Bookmark) => void;
  onManage: () => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; b: Bookmark } | null>(
    null,
  );
  const [vmOpen, setVmOpen] = useState(false);
  return (
    <div className="flex h-[34px] shrink-0 items-center gap-0.5 overflow-hidden border-b border-black/30 bg-[#35363a] px-2">
      <div className="cb-noscroll flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
        {bookmarks.length === 0 && (
          <span className="px-2 text-[12px] text-[#9aa0a6]">
            按網址列的星號 ☆ 即可把網頁加到這裡
          </span>
        )}
        {bookmarks.map((b) => (
          <button
            key={b.id}
            title={`${b.title}\n${b.url}`}
            className="flex h-7 max-w-[180px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-[#e8eaed] hover:bg-white/10"
            onClick={() => send({ t: "nav", input: b.url })}
            onAuxClick={(e) => {
              if (e.button === 1) send({ t: "newtab", input: b.url });
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, b });
            }}
          >
            <Favicon url={b.url} size={16} />
            <span className="truncate">{b.title}</span>
          </button>
        ))}
      </div>
      <FileOpener cid={cid} send={send} />
      <button
        title="伺服器虛擬機 (QEMU / noVNC)"
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-[#e8eaed] hover:bg-white/10"
        onClick={() => setVmOpen(true)}
      >
        <Icon name="globe" size={16} className="text-[#9aa0a6]" />
        VM 桌面
      </button>
      {vmOpen && <VmDesktop cid={cid} onClose={() => setVmOpen(false)} />}
      <button
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-[#e8eaed] hover:bg-white/10"
        onClick={onManage}
      >
        <Icon name="folder" size={16} className="text-[#9aa0a6]" />
        所有書籤
      </button>
      {menu && (
        <PopupMenu
          x={menu.x}
          y={menu.y}
          width={220}
          onClose={() => setMenu(null)}
          items={[
            {
              label: "在新分頁中開啟",
              onClick: () => send({ t: "newtab", input: menu.b.url }),
            },
            { divider: true },
            { label: "重新命名…", onClick: () => onRename(menu.b) },
            { label: "刪除", onClick: () => onRemove(menu.b.id) },
          ]}
        />
      )}
    </div>
  );
}

export function BookmarkBubble({
  bookmark,
  onDone,
  onRemove,
  onClose,
}: {
  bookmark: Bookmark;
  onDone: (title: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(bookmark.title);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("mousedown", down, true);
    return () => window.removeEventListener("mousedown", down, true);
  }, [onClose]);

  const content: ReactNode = (
    <>
      <div className="mb-3 text-[15px] font-medium">已加入書籤</div>
      <label className="mb-1 block text-[12px] text-[#9aa0a6]">名稱</label>
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onDone(title);
          if (e.key === "Escape") onClose();
        }}
        onFocus={(e) => e.currentTarget.select()}
        className="mb-4 h-8 w-full rounded border border-[#5f6368] bg-[#202124] px-2 text-[13px] outline-none focus:border-[#8ab4f8]"
      />
      <div className="flex justify-end gap-2">
        <button
          className="rounded-full px-4 py-1.5 text-[13px] text-[#8ab4f8] hover:bg-white/10"
          onClick={onRemove}
        >
          移除
        </button>
        <button
          className="rounded-full bg-[#8ab4f8] px-4 py-1.5 text-[13px] font-medium text-[#202124] hover:bg-[#aecbfa]"
          onClick={() => onDone(title)}
        >
          完成
        </button>
      </div>
    </>
  );

  return (
    <div
      ref={ref}
      className="absolute right-0 top-full z-[60] mt-2 w-[300px] rounded-xl border border-white/10 bg-[#292a2d] p-4 text-[#e8eaed] shadow-[0_8px_24px_rgba(0,0,0,0.55)]"
    >
      {content}
    </div>
  );
}
