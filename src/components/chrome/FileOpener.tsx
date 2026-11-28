"use client";

import { useEffect, useRef, useState } from "react";
import type { Cmd } from "@/lib/browser/types";
import { Icon } from "./icons";
import VmRunner, { detectVmKind, type VmKind } from "./VmRunner";

/** 可以直接在網頁分頁裡顯示的類型 */
const RENDERABLE = new Set([
  "html", "htm", "xhtml", "txt", "text", "log", "md", "markdown", "csv", "tsv",
  "xml", "xsl", "rss", "json", "yaml", "yml", "toml", "ini", "conf", "cfg",
  "css", "scss", "less", "js", "mjs", "cjs", "ts", "tsx", "jsx", "vue", "svelte",
  "py", "rb", "go", "rs", "java", "c", "cc", "cpp", "h", "hpp", "cs", "php",
  "pl", "lua", "sh", "bash", "zsh", "bat", "cmd", "ps1", "sql", "r", "swift",
  "kt", "scala", "dart", "ex", "exs", "erl", "hs", "ml", "clj", "zig",
  "svg", "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif",
  "pdf", "rtf", "tex", "srt", "vtt", "ass", "sub", "env", "gitignore",
  "dockerfile", "makefile", "editorconfig", "prettierrc", "babelrc",
]);

/** 作業系統專屬、瀏覽器無法執行的類型 (執行檔會先交給 VM 判斷) */
const NATIVE = new Set([
  "msi", "dll", "scr", "com", "dmg", "pkg", "app", "appimage",
  "apk", "aab", "deb", "rpm", "flatpak", "snap", "iso", "vhd", "vhdx",
  "bin", "run", "msix", "msixbundle", "appxbundle", "jar", "war",
  "exe",
]);

/** 瀏覽器打不開的壓縮檔 */
const ARCHIVE = new Set([
  "zip", "rar", "7z", "tar", "gz", "bz2", "xz", "zst", "tgz", "lz",
]);

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
}

export default function FileOpener({
  cid,
  send,
}: {
  cid: string;
  send: (cmd: Cmd) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [vm, setVm] = useState<{ file: File; kind: VmKind } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = (message: string) => {
    setToast(message);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setToast(null), 5000);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "o"
      ) {
        e.preventDefault();
        e.stopPropagation();
        inputRef.current?.click();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const saveToDevice = (file: File, message: string) => {
    try {
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      notify("無法儲存這個檔案");
      return;
    }
    notify(message);
  };

  const open = async (file: File) => {
    const ext = extOf(file.name);
    if (file.size === 0) {
      notify("這個檔案是空的");
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      notify("檔案超過 6MB,無法在瀏覽器中開啟");
      return;
    }

    // 執行檔 → 交給 VM 判斷格式並執行 (DOS 程式會真的跑起來)
    const vmKind = await detectVmKind(file).catch(() => null);
    if (vmKind) {
      setVm({ file, kind: vmKind });
      return;
    }

    if (NATIVE.has(ext)) {
      saveToDevice(file, `.${ext} 無法在瀏覽器中執行,已存到你的裝置`);
      return;
    }
    if (ARCHIVE.has(ext)) {
      saveToDevice(file, `瀏覽器打不開壓縮檔,已存到你的裝置`);
      return;
    }
    if (!RENDERABLE.has(ext) && ext.length > 0) {
      notify(`正在用 Chromium 開啟 ${file.name}…`);
    }
    try {
      const res = await fetch("/api/browser/files", {
        method: "POST",
        headers: {
          "content-type": file.type || "application/octet-stream",
          "x-file-name": encodeURIComponent(file.name),
          "x-cid": cid,
        },
        body: file,
      });
      const data = (await res.json().catch(() => null)) as {
        url?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.url) {
        notify(data?.error ?? "無法開啟這個檔案");
        return;
      }
      send({ t: "openFile", url: data.url });
      notify(`已在分頁中開啟 ${file.name}`);
    } catch {
      notify("上傳檔案失敗,請再試一次");
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void open(file);
        }}
      />
      <button
        title="開啟檔案 (Ctrl+O)"
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-[#e8eaed] hover:bg-white/10"
        onClick={() => inputRef.current?.click()}
      >
        <Icon name="file" size={16} className="text-[#9aa0a6]" />
        開啟檔案
      </button>
      {vm && (
        <VmRunner
          file={vm.file}
          kind={vm.kind}
          onClose={() => setVm(null)}
          onSave={() => {
            saveToDevice(
              vm.file,
              `${vm.file.name} 已存到你的裝置,請在電腦上開啟`,
            );
            setVm(null);
          }}
        />
      )}
      {toast && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-[130] max-w-[80%] -translate-x-1/2 truncate rounded-lg bg-[#e8eaed] px-4 py-2.5 text-[13px] text-[#202124] shadow-xl">
          {toast}
        </div>
      )}
    </>
  );
}
