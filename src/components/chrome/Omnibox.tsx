"use client";

import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { Cmd, InternalPage, TabInfo } from "@/lib/browser/types";
import { fileLabel, internalUrl } from "@/lib/browser/url";
import { Icon, type IconName } from "./icons";
import { INTERNAL_TITLES } from "./ui";

interface Suggestion {
  type: "typed" | "search" | "history" | "bookmark";
  text: string;
  title?: string;
  url?: string;
}

const ICON_FOR: Record<Suggestion["type"], IconName> = {
  typed: "search",
  search: "search",
  history: "history",
  bookmark: "star",
};

export default function Omnibox({
  cid,
  tab,
  send,
  inputRef,
  onSubmitted,
  rightSlot,
}: {
  cid: string;
  tab: TabInfo | undefined;
  send: (cmd: Cmd) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  onSubmitted: () => void;
  rightSlot: ReactNode;
}) {
  const display = tab
    ? tab.internal
      ? internalUrl(tab.internal)
      : tab.url === "about:blank"
        ? ""
        : tab.url
    : "";

  const [focused, setFocused] = useState(false);
  const [text, setText] = useState("");
  const [items, setItems] = useState<Suggestion[]>([]);
  const [hi, setHi] = useState(-1);
  const [open, setOpen] = useState(false);
  const justFocused = useRef(false);

  const typed = focused && text !== display && text.trim() !== "";

  useEffect(() => {
    if (!typed) return;
    const ac = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/browser/suggest?cid=${cid}&q=${encodeURIComponent(text.trim())}`,
          { signal: ac.signal },
        );
        if (!res.ok) return;
        const data = (await res.json()) as { items: Suggestion[] };
        setItems(data.items);
        setHi(-1);
        setOpen(true);
      } catch {
        // 取消或失敗時略過
      }
    }, 120);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [text, typed, cid]);

  const rows: Suggestion[] =
    typed && open ? [{ type: "typed", text: text.trim() }, ...items] : [];

  const submit = (value: string) => {
    setFocused(false);
    setOpen(false);
    setHi(-1);
    inputRef.current?.blur();
    send({ t: "nav", input: value });
    onSubmitted();
  };

  const hiRow = hi >= 0 ? rows[hi] : undefined;
  const shown = focused ? (hiRow ? (hiRow.url ?? hiRow.text) : text) : display;

  // 失焦狀態下的漂亮顯示:網域白色、路徑灰色
  let pretty: ReactNode = null;
  let insecure = false;
  if (!focused) {
    const file = fileLabel(display);
    if (tab?.internal === "newtab") {
      pretty = null;
    } else if (file) {
      pretty = (
        <>
          <span className="text-[#9aa0a6]">本機檔案 · </span>
          <span>{file}</span>
        </>
      );
    } else if (tab?.internal) {
      pretty = (
        <>
          <span className="text-[#9aa0a6]">chrome://</span>
          <span>{tab.internal}</span>
        </>
      );
    } else if (display) {
      try {
        const u = new URL(display);
        insecure = u.protocol === "http:";
        const rest = (u.pathname === "/" ? "" : u.pathname) + u.search + u.hash;
        pretty = (
          <>
            {insecure && <span className="text-[#9aa0a6]">http://</span>}
            <span>{u.host}</span>
            <span className="text-[#9aa0a6]">{rest}</span>
          </>
        );
      } catch {
        pretty = <span>{display}</span>;
      }
    }
  }

  const leadIcon: IconName = insecure
    ? "warning"
    : tab?.internal && tab.internal !== "newtab"
      ? "info"
      : display
        ? "tune"
        : "search";

  return (
    <div className="relative min-w-0 flex-1">
      <div
        className={`flex h-[34px] items-center rounded-full bg-[#202124] pl-1 pr-1 ${
          focused
            ? "ring-2 ring-[#8ab4f8]"
            : "hover:bg-[#2b2c2f]"
        }`}
      >
        <span
          className={`mr-0.5 flex h-[26px] shrink-0 items-center gap-1 rounded-full px-2 ${
            insecure ? "text-[#f28b82]" : "text-[#bdc1c6]"
          } ${focused ? "" : "hover:bg-white/10"}`}
          title={insecure ? "連線不安全" : "網站資訊"}
        >
          <Icon name={leadIcon} size={16} />
          {insecure && !focused && <span className="text-[12px]">不安全</span>}
        </span>
        <div className="relative h-full min-w-0 flex-1">
          <input
            ref={inputRef}
            value={shown}
            spellCheck={false}
            autoComplete="off"
            aria-label="網址列"
            placeholder="在 Google 搜尋,或輸入網址"
            className={`h-full w-full bg-transparent text-[14px] outline-none placeholder:text-[#9aa0a6] ${
              focused ? "text-[#e8eaed]" : "text-transparent"
            }`}
            onFocus={(e) => {
              justFocused.current = true;
              setFocused(true);
              setText(display);
              setOpen(false);
              setItems([]);
              setHi(-1);
              e.currentTarget.select();
            }}
            onMouseUp={(e) => {
              if (justFocused.current) {
                e.preventDefault();
                justFocused.current = false;
              }
            }}
            onBlur={() => {
              setFocused(false);
              setOpen(false);
              setHi(-1);
            }}
            onChange={(e) => {
              setText(e.target.value);
              setHi(-1);
              if (!e.target.value.trim()) setOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                const value = hiRow ? (hiRow.url ?? hiRow.text) : text;
                if (e.altKey) {
                  send({ t: "newtab", input: value });
                  setFocused(false);
                  inputRef.current?.blur();
                } else {
                  submit(value);
                }
              } else if (e.key === "ArrowDown" && rows.length) {
                e.preventDefault();
                setHi((h) => (h + 1) % rows.length);
              } else if (e.key === "ArrowUp" && rows.length) {
                e.preventDefault();
                setHi((h) => (h <= 0 ? rows.length - 1 : h - 1));
              } else if (e.key === "Escape") {
                e.preventDefault();
                if (open) {
                  setOpen(false);
                  setHi(-1);
                } else {
                  setFocused(false);
                  inputRef.current?.blur();
                }
              }
            }}
          />
          {!focused && pretty && (
            <div className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-nowrap text-[14px] text-[#e8eaed]">
              {pretty}
            </div>
          )}
        </div>
        {rightSlot}
      </div>

      {rows.length > 0 && (
        <div
          className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-2xl border border-white/10 bg-[#292a2d] py-2 shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
          role="listbox"
        >
          {rows.map((r, i) => (
            <div
              key={`${r.type}-${r.text}-${i}`}
              role="option"
              aria-selected={i === hi}
              className={`flex h-9 cursor-default items-center gap-3 px-4 text-[14px] ${
                i === hi ? "bg-white/10" : "hover:bg-white/5"
              }`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHi(i)}
              onClick={() => submit(r.url ?? r.text)}
            >
              <Icon
                name={ICON_FOR[r.type]}
                size={16}
                className="shrink-0 text-[#9aa0a6]"
              />
              {r.type === "history" || r.type === "bookmark" ? (
                <>
                  <span className="min-w-0 max-w-[45%] truncate text-[#e8eaed]">
                    {r.title || r.text}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-[#8ab4f8]">
                    — {r.text}
                  </span>
                </>
              ) : r.type === "typed" ? (
                <>
                  <span className="min-w-0 truncate text-[#e8eaed]">{r.text}</span>
                  <span className="shrink-0 text-[12px] text-[#9aa0a6]">
                    — Google 搜尋
                  </span>
                </>
              ) : (
                <span className="min-w-0 truncate text-[#e8eaed]">{r.text}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function internalLabel(p: InternalPage) {
  return INTERNAL_TITLES[p];
}
