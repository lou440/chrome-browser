"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

type Phase = "boot" | "connecting" | "on" | "error";

interface RfbLike {
  scaleViewport: boolean;
  resizeSession: boolean;
  focus: () => void;
  disconnect: () => void;
  addEventListener: (type: string, fn: (ev: unknown) => void) => void;
}

/** 繞過打包器,在執行時期載入 noVNC 的 ES module */
const runtimeImport = new Function(
  "p",
  "return import(p)",
) as (p: string) => Promise<{ default: new (t: HTMLElement, u: string, o?: unknown) => RfbLike }>;

export default function VmDesktop({
  cid,
  onClose,
}: {
  cid: string;
  onClose: () => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rfbRef = useRef<RfbLike | null>(null);
  const phaseRef = useRef<Phase>("boot");
  const [phase, setPhase] = useState<Phase>("boot");
  const [msg, setMsg] = useState("正在啟動伺服器端 QEMU 虛擬機…");

  const set = (p: Phase, m?: string) => {
    phaseRef.current = p;
    setPhase(p);
    if (m !== undefined) setMsg(m);
  };

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        set("boot", "正在啟動伺服器端 QEMU 虛擬機 (軟體模擬,第一次開機較慢)…");
        const res = await fetch(`/api/vm/start?cid=${encodeURIComponent(cid)}` , {
          method: "POST",
          headers: { "x-cid": cid },
        });
        const st = (await res.json().catch(() => null)) as {
          state?: string;
          error?: string;
        } | null;
        if (cancelled) return;
        if (!res.ok || st?.state === "error") {
          set(
            "error",
            st?.error ?? `虛擬機啟動失敗 (HTTP ${res.status})`,
          );
          return;
        }

        set("connecting", "正在連線到虛擬機畫面…");
        const mod = await runtimeImport("/novnc/core/rfb.js");
        if (cancelled || !hostRef.current) return;

        const proto = location.protocol === "https:" ? "wss" : "ws";
        const rfb = new mod.default(
          hostRef.current,
          `${proto}://${location.host}/vmws`,
        );
        rfb.scaleViewport = true;
        rfb.resizeSession = false;
        rfbRef.current = rfb;

        rfb.addEventListener("connect", () => {
          if (!cancelled) set("on", "");
          rfb.focus();
        });
        rfb.addEventListener("disconnect", () => {
          if (cancelled) return;
          if (phaseRef.current === "on") {
            set("error", "與虛擬機的連線中斷");
          }
        });
        rfb.addEventListener("securityfailure", (ev) => {
          if (cancelled) return;
          const e = ev as { detail?: { reason?: string } };
          set("error", `VNC 驗證失敗:${e?.detail?.reason ?? "未知"}`);
        });
      } catch (e) {
        if (!cancelled) {
          set("error", e instanceof Error ? e.message : String(e));
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        rfbRef.current?.disconnect();
      } catch {
        // ignore
      }
      rfbRef.current = null;
    };
  }, [cid]);

  const shutdown = async () => {
    try {
      await fetch("/api/vm/stop", {
        method: "POST",
        headers: { "x-cid": cid },
      });
    } catch {
      // ignore
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[200] flex flex-col bg-[#0b0d10]">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-white/10 bg-[#1b1d21] px-4">
        <span className="flex h-6 w-6 items-center justify-center rounded bg-[#394150]">
          <Icon name="globe" size={15} className="text-[#8ab4f8]" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-[#e8eaed]">
          伺服器虛擬機
        </span>
        <span className="shrink-0 rounded-full bg-[#2b3038] px-2.5 py-0.5 text-[11px] text-[#9aa0a6]">
          QEMU · x86-64 · TCG
        </span>
        <button
          className="rounded-full px-3 py-1 text-[12px] text-[#f28b82] hover:bg-white/10"
          onClick={() => void shutdown()}
        >
          關閉虛擬機
        </button>
        <button
          aria-label="關閉"
          className="flex h-7 w-7 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/10"
          onClick={onClose}
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="relative min-h-0 flex-1 bg-black">
        <div ref={hostRef} className="absolute inset-0 overflow-hidden" />

        {phase !== "on" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#0b0d10] px-6 text-center">
            {phase === "error" ? (
              <>
                <Icon name="warning" size={40} className="text-[#f28b82]" />
                <p className="max-w-[560px] text-[14px] text-[#f28b82]">{msg}</p>
                <button
                  className="rounded-full bg-[#8ab4f8] px-5 py-2 text-[13px] font-medium text-[#202124] hover:bg-[#aecbfa]"
                  onClick={onClose}
                >
                  關閉
                </button>
              </>
            ) : (
              <>
                <div className="cb-spinner cb-spinner-lg" />
                <p className="max-w-[560px] text-[14px] text-[#9aa0a6]">{msg}</p>
                <p className="max-w-[560px] text-[12px] text-[#5f6368]">
                  沒有硬體虛擬化 (KVM),全部靠 CPU 軟體模擬,開機需要一兩分鐘
                </p>
              </>
            )}
          </div>
        )}
      </div>

      {phase === "on" && (
        <div className="flex h-8 shrink-0 items-center gap-4 border-t border-white/10 bg-[#1b1d21] px-4 text-[11px] text-[#9aa0a6]">
          <span>滑鼠與鍵盤直接輸入虛擬機</span>
          <span className="text-[#5f6368]">
            連線位址:{location.host}/vmws
          </span>
        </div>
      )}
    </div>
  );
}
