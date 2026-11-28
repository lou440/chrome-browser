"use client";

import { useState } from "react";
import type { InternalPage, TabInfo } from "@/lib/browser/types";
import { faviconUrl, fileLabel, hostOf } from "@/lib/browser/url";
import { Icon, type IconName } from "./icons";

export const INTERNAL_TITLES: Record<InternalPage, string> = {
  newtab: "新分頁",
  history: "歷史記錄",
  bookmarks: "書籤",
  downloads: "下載內容",
  version: "關於 Chromium",
};

export const INTERNAL_ICONS: Record<InternalPage, IconName> = {
  newtab: "search",
  history: "history",
  bookmarks: "star",
  downloads: "download",
  version: "info",
};

export function tabTitle(tab: TabInfo): string {
  if (tab.internal) return INTERNAL_TITLES[tab.internal];
  if (tab.title) return tab.title;
  const file = fileLabel(tab.url);
  if (file) return file;
  if (tab.url && tab.url !== "about:blank") {
    return tab.loading ? hostOf(tab.url) || tab.url : hostOf(tab.url) || tab.url;
  }
  return "新分頁";
}

export function Favicon({
  url,
  size = 16,
  className = "",
}: {
  url: string;
  size?: number;
  className?: string;
}) {
  const src = faviconUrl(url);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  if (!src || failedFor === src) {
    return (
      <Icon
        name="globe"
        size={size}
        className={`shrink-0 text-[#9aa0a6] ${className}`}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      draggable={false}
      className={`shrink-0 rounded-[3px] ${className}`}
      onError={() => setFailedFor(src)}
    />
  );
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}
