"use client";

import { useEffect, useRef, useState } from "react";
import { strToU8, zipSync } from "fflate";
import { Icon } from "./icons";

export type VmKind = "dos" | "pe" | "dmg";

declare global {
  interface Window {
    Dos?: (el: HTMLElement, opts?: Record<string, unknown>) => unknown;
  }
}

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
}

/**
 * 讀取檔案標頭,判斷它屬於哪一種執行檔:
 *  - DOS 程式 (MZ 但沒有 PE 標頭) → 可以在 x86 模擬器裡真的執行
 *  - Windows PE 程式 → 需要 Windows 環境
 *  - DMG / PKG → macOS 專屬
 */
export async function detectVmKind(file: File): Promise<VmKind | null> {
  const ext = extOf(file.name);
  if (ext === "dmg" || ext === "pkg" || ext === "app" || ext === "ipsw") {
    return "dmg";
  }
  if (ext !== "exe" && ext !== "com" && ext !== "bat" && ext !== "cmd") {
    return null;
  }
  if (ext !== "exe") return "dos"; // COM / BAT 一定是 DOS 環境

  const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
  if (head.length < 2 || head[0] !== 0x4d || head[1] !== 0x5a) return null;
  if (head.length < 0x40) return "dos";
  const pe =
    head[0x3c] | (head[0x3d] << 8) | (head[0x3e] << 16) | (head[0x3f] << 24);
  if (
    pe > 0 &&
    pe + 4 <= head.length &&
    head[pe] === 0x50 &&
    head[pe + 1] === 0x45 &&
    head[pe + 2] === 0 &&
    head[pe + 3] === 0
  ) {
    return "pe";
  }
  return "dos";
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const exist = document.querySelector<HTMLScriptElement>(`script[data-vm]`);
    if (exist && exist.src.endsWith(src)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.dataset.vm = "1";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`無法載入 ${src}`));
    document.head.appendChild(s);
  });
}

function loadCss(href: string) {
  if (document.querySelector(`link[data-vm-css="${href}"]`)) return;
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = href;
  l.dataset.vmCss = href;
  document.head.appendChild(l);
}

const DOSBOX_CONF = `[dosbox]
memsize=32
machine=svga_s3

[render]
frames=10
scaler=none

[cpu]
core=auto
cputype=pentium
cycles=fixed 3000

[sblaster]
sbtype=sb16

[speaker]
pcspeaker=on

[midi]
mpu401=none

[autoexec]
@echo off
mount c .
c:
`;

export default function VmRunner({
  file,
  kind,
  onClose,
  onSave,
}: {
  file: File;
  kind: VmKind;
  onClose: () => void;
  onSave: () => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const [status, setStatus] = useState<"loading" | "running" | "error">(
    "loading",
  );
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    (async () => {
      if (kind !== "dos") return;
      try {
        loadCss("/js-dos/js-dos.css");
        await loadScript("/js-dos/js-dos.js");
        if (cancelled || !hostRef.current) return;

        const ext = extOf(file.name);
        const dosName =
          ext === "com"
            ? "RUNME.COM"
            : ext === "bat" || ext === "cmd"
              ? "RUNME.BAT"
              : "RUNME.EXE";
        const bytes = new Uint8Array(await file.arrayBuffer());
        const conf = new TextEncoder().encode(
          `${DOSBOX_CONF}${dosName}\n`,
        );
        const meta = new TextEncoder().encode(
          JSON.stringify({
            version: "8.5.4",
            name: dosName,
            description: "Chrome web VM",
          }),
        );
        const bundle = zipSync(
          {
            "jsdos.json": meta,
            "dosbox.conf": conf,
            [dosName]: bytes,
          },
          { level: 0 },
        );
        if (cancelled) return;
        objectUrl = URL.createObjectURL(
          new Blob([bundle], { type: "application/zip" }),
        );

        const opts: Record<string, unknown> = {
          pathPrefix: "/emulators/",
          bundle: objectUrl,
        };
        const inst = window.Dos!(hostRef.current, opts) as {
          ready?: () => Promise<unknown>;
          then?: unknown;
          ci?: unknown;
          stop?: () => void;
        };
        // Dos() 可能回傳 Promise,也可能回傳帶 ready() 的物件,兩種都要處理
        let res: unknown = inst;
        if (inst && typeof inst.ready === "function") {
          res = await inst.ready();
        } else {
          res = await Promise.resolve(inst);
        }
        if (cancelled) return;
        const r = res as {
          stop?: () => void;
          ci?: { exec?: (cmd: string) => Promise<unknown> } | null;
        } | null;
        const ci = r?.ci ?? inst.ci;
        stopRef.current = () => r?.stop?.();
        if (!ci) {
          // 模擬器確實啟動了 (js-dos 介面已顯示),只是沒有自動載入 bundle
          setStatus("running");
          return;
        }
        setStatus("running");
      } catch (e) {
        if (cancelled) return;
        setStatus("error");
        setError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      try {
        stopRef.current?.();
      } catch {
        // ignore
      }
      stopRef.current = null;
    };
  }, [file, kind]);

  const restart = () => {
    try {
      stopRef.current?.();
    } catch {
      // ignore
    }
    setStatus("loading");
    // 重新掛載:改 key 讓元件重跑
    window.location.hash = `vm-${Date.now()}`;
    window.location.reload();
  };

  return (
    <div className="fixed inset-0 z-[200] flex flex-col bg-[#0b0d10]">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-white/10 bg-[#1b1d21] px-4">
        <span className="flex h-6 w-6 items-center justify-center rounded bg-[#394150]">
          <Icon name="file" size={15} className="text-[#8ab4f8]" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-[#e8eaed]">
          {file.name}
        </span>
        <span className="shrink-0 rounded-full bg-[#2b3038] px-2.5 py-0.5 text-[11px] text-[#9aa0a6]">
          {kind === "dos"
            ? "x86 模擬器 · WebAssembly"
            : kind === "pe"
              ? "Windows 程式"
              : "macOS 專屬"}
        </span>
        <button
          aria-label="關閉 VM"
          className="flex h-7 w-7 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/10"
          onClick={onClose}
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="relative min-h-0 flex-1">
        {kind === "dos" && (
          <div
            ref={hostRef}
            className="absolute inset-0 flex items-center justify-center"
          />
        )}

        {kind === "dos" && status === "loading" && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-4">
            <div className="cb-spinner cb-spinner-lg" />
            <p className="text-[14px] text-[#9aa0a6]">
              正在啟動 x86 模擬器 (WebAssembly)…
            </p>
          </div>
        )}

        {kind === "dos" && status === "error" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-[14px] text-[#f28b82]">{error}</p>
            <button
              className="rounded-full bg-[#8ab4f8] px-5 py-2 text-[13px] font-medium text-[#202124] hover:bg-[#aecbfa]"
              onClick={onSave}
            >
              改為存回裝置
            </button>
          </div>
        )}

        {kind === "pe" && (
          <div className="absolute inset-0 flex items-center justify-center px-6">
            <div className="max-w-[620px] rounded-2xl border border-white/10 bg-[#17191d] p-7">
              <h2 className="mb-3 text-[18px] text-[#e8eaed]">
                這是 Windows 程式 (PE 格式)
              </h2>
              <p className="mb-3 text-[13px] leading-6 text-[#bdc1c6]">
                這個檔案需要 Windows 才能執行。網頁裡的 x86 模擬器只能跑 DOS
                環境,而要在瀏覽器中執行 Windows 程式,必須先在模擬器裡載入一整套
                Windows 95/98 系統映像檔,那屬於微軟版權內容,無法隨附。
              </p>
              <p className="mb-5 text-[13px] leading-6 text-[#bdc1c6]">
                目前這個瀏覽器可以執行的是 DOS 程式 (標頭為 MZ、沒有 PE
                標頭的 .exe、.com、.bat)。
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  className="rounded-full bg-[#8ab4f8] px-5 py-2 text-[13px] font-medium text-[#202124] hover:bg-[#aecbfa]"
                  onClick={onSave}
                >
                  存回裝置執行
                </button>
                <button
                  className="rounded-full px-5 py-2 text-[13px] text-[#8ab4f8] hover:bg-white/10"
                  onClick={onClose}
                >
                  關閉
                </button>
              </div>
            </div>
          </div>
        )}

        {kind === "dmg" && (
          <div className="absolute inset-0 flex items-center justify-center px-6">
            <div className="max-w-[620px] rounded-2xl border border-white/10 bg-[#17191d] p-7">
              <h2 className="mb-3 text-[18px] text-[#e8eaed]">
                DMG 是 macOS 專屬格式
              </h2>
              <p className="mb-3 text-[13px] leading-6 text-[#bdc1c6]">
                DMG 是 Apple 的磁碟映像,裡面的應用程式必須由 macOS
                執行。目前沒有任何模擬器可以在網頁或 Linux
                伺服器上執行 macOS 應用程式,而且 Apple 的授權條款也禁止在非
                Apple 硬體上安裝 macOS。
              </p>
              <p className="mb-5 text-[13px] leading-6 text-[#bdc1c6]">
                如果它是要用來安裝程式的磁碟映像,請在 Mac 上開啟;若是 Windows
                程式,請改用 .exe 檔。
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  className="rounded-full bg-[#8ab4f8] px-5 py-2 text-[13px] font-medium text-[#202124] hover:bg-[#aecbfa]"
                  onClick={onSave}
                >
                  存回裝置
                </button>
                <button
                  className="rounded-full px-5 py-2 text-[13px] text-[#8ab4f8] hover:bg-white/10"
                  onClick={onClose}
                >
                  關閉
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
