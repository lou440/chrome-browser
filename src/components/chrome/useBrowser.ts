"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Cmd,
  DialogKind,
  DownloadInfo,
  ServerEvent,
  TabInfo,
} from "@/lib/browser/types";

export interface RemoteDialog {
  kind: DialogKind;
  message: string;
  defaultValue: string;
  origin: string;
}

export type Status = "connecting" | "open" | "error";

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

function copyToClipboard(text: string) {
  const fallback = () => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    } catch {
      // ignore
    }
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(fallback);
  } else {
    fallback();
  }
}

export function useBrowser(
  cid: string | null,
  opts: { onDownloadComplete?: (d: DownloadInfo) => void } = {},
) {
  const [status, setStatus] = useState<Status>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [activeId, setActiveId] = useState("");
  const [downloads, setDownloads] = useState<DownloadInfo[]>([]);
  const [info, setInfo] = useState({ version: "", userAgent: "" });
  const [pageFullscreen, setPageFullscreen] = useState(false);
  const [dialog, setDialog] = useState<RemoteDialog | null>(null);
  const [toast, setToast] = useState<{ id: number; message: string } | null>(
    null,
  );
  const [nonce, setNonce] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cursorRef = useRef("default");
  const sizeRef = useRef({ w: 1280, h: 720 });
  const activeRef = useRef("");
  const bitmapRef = useRef<ImageBitmap | null>(null);
  const rafRef = useRef(0);
  const frameSeqRef = useRef(0);
  const drawnSeqRef = useRef(0);
  const queueRef = useRef<Cmd[]>([]);
  const inflightRef = useRef(false);
  const moveInflightRef = useRef(0);
  const cidRef = useRef(cid);
  const resizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dlPrevRef = useRef(new Map<string, string>());
  const optsRef = useRef(opts);
  const statusRef = useRef<Status>("connecting");

  useEffect(() => {
    optsRef.current = opts;
  });
  useEffect(() => {
    cidRef.current = cid;
  }, [cid]);

  // ── 指令送出 (依序、合併滑鼠移動) ──
  const flush = useCallback(async () => {
    const q = queueRef.current;
    if (q.length === 0) return;
    const id = cidRef.current;
    if (!id) return;
    if (statusRef.current !== "open") {
      // 還沒連上伺服器時指令沒有意義 (連線時會帶上目前視窗大小)
      q.length = 0;
      return;
    }
    const post = (cmds: Cmd[], ordered: boolean) =>
      fetch("/api/browser/cmd", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cid: id, cmds }),
      })
        .catch(() => undefined)
        .finally(() => {
          if (ordered) {
            inflightRef.current = false;
          } else {
            moveInflightRef.current--;
          }
          if (q.length > 0) void flush();
        });

    const cmds = q.splice(0, 200);
    const moveOnly = cmds.every((c) => c.t === "mouse");

    // 滑鼠移動走獨立通道 (最多 3 個佇列),不必等前一批回應。
    // 座標是絕對值,即使回應順序顛倒也不會點錯地方,
    // 但若跟其他指令共用一個佇列,代理的往返延遲會直接變成游標延遲。
    if (moveOnly) {
      if (moveInflightRef.current < 3) {
        moveInflightRef.current++;
        void post(cmds, false);
      } else {
        q.unshift(...cmds);
        if (q.length > 600) q.splice(0, q.length - 600);
      }
      return;
    }

    if (inflightRef.current) {
      q.unshift(...cmds);
      if (q.length > 600) q.splice(0, q.length - 600);
      return;
    }
    inflightRef.current = true;
    void post(cmds, true);
  }, []);

  const send = useCallback(
    (cmd: Cmd) => {
      const q = queueRef.current;
      const last = q[q.length - 1];
      if (cmd.t === "mouse" && last && last.t === "mouse") {
        if (cmd.k === "move" && last.k === "move") {
          q[q.length - 1] = cmd;
          void flush();
          return;
        }
        if (cmd.k === "wheel" && last.k === "wheel") {
          last.dx = (last.dx ?? 0) + (cmd.dx ?? 0);
          last.dy = (last.dy ?? 0) + (cmd.dy ?? 0);
          last.x = cmd.x;
          last.y = cmd.y;
          void flush();
          return;
        }
      }
      q.push(cmd);
      void flush();
    },
    [flush],
  );

  const setViewportSize = useCallback(
    (w: number, h: number) => {
      w = Math.max(200, Math.floor(w));
      h = Math.max(120, Math.floor(h));
      if (sizeRef.current.w === w && sizeRef.current.h === h) return;
      sizeRef.current = { w, h };
      if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = setTimeout(() => {
        send({ t: "resize", w, h });
      }, 150);
    },
    [send],
  );

  // ── 畫面繪製 ──
  const draw = useCallback(() => {
    rafRef.current = 0;
    const bmp = bitmapRef.current;
    const canvas = canvasRef.current;
    if (!bmp || !canvas) return;
    if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
      canvas.width = bmp.width;
      canvas.height = bmp.height;
    }
    canvas.getContext("2d")?.drawImage(bmp, 0, 0);
  }, []);

  const clearCanvas = useCallback(() => {
    bitmapRef.current?.close();
    bitmapRef.current = null;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }, []);

  const onFrame = useCallback(
    (payload: Uint8Array) => {
      const seq = ++frameSeqRef.current;
      const blob = new Blob([payload.slice()], { type: "image/jpeg" });
      createImageBitmap(blob)
        .then((bmp) => {
          if (seq < drawnSeqRef.current) {
            bmp.close();
            return;
          }
          drawnSeqRef.current = seq;
          bitmapRef.current?.close();
          bitmapRef.current = bmp;
          if (!rafRef.current) rafRef.current = requestAnimationFrame(draw);
        })
        .catch(() => undefined);
    },
    [draw],
  );

  // ── 串流連線 ──
  useEffect(() => {
    if (!cid) return;
    const ac = new AbortController();
    const decoder = new TextDecoder();

    const handleEvent = (ev: ServerEvent) => {
      switch (ev.t) {
        case "init":
          activeRef.current = ev.activeId;
          setTabs(ev.tabs);
          setActiveId(ev.activeId);
          setDownloads(ev.downloads);
          setInfo({ version: ev.version, userAgent: ev.userAgent });
          setPageFullscreen(ev.pageFullscreen);
          dlPrevRef.current = new Map(ev.downloads.map((d) => [d.id, d.state]));
          break;
        case "tabs":
          if (ev.activeId !== activeRef.current) {
            activeRef.current = ev.activeId;
            clearCanvas();
          }
          setTabs(ev.tabs);
          setActiveId(ev.activeId);
          break;
        case "cursor":
          // 直接寫進 canvas 的 style:滑鼠移動時每秒會來好幾次,
          // 若走 React state 會讓整個介面 (分頁列、書籤列…) 反覆重繪而變卡
          if (cursorRef.current !== ev.cursor) {
            cursorRef.current = ev.cursor;
            if (canvasRef.current) canvasRef.current.style.cursor = ev.cursor;
          }
          break;
        case "fullscreen":
          setPageFullscreen(ev.on);
          break;
        case "dialog":
          setDialog({
            kind: ev.kind,
            message: ev.message,
            defaultValue: ev.defaultValue,
            origin: ev.origin,
          });
          break;
        case "dialogClosed":
          setDialog(null);
          break;
        case "downloads":
          for (const d of ev.downloads) {
            const prev = dlPrevRef.current.get(d.id);
            if (d.state === "completed" && prev === "inProgress") {
              optsRef.current.onDownloadComplete?.(d);
            }
            dlPrevRef.current.set(d.id, d.state);
          }
          setDownloads(ev.downloads);
          break;
        case "clipboard":
          copyToClipboard(ev.text);
          break;
        case "toast":
          setToast({ id: Date.now() + Math.random(), message: ev.message });
          break;
        case "ping":
          break;
      }
    };

    const readStream = async (body: ReadableStream<Uint8Array>) => {
      const reader = body.getReader();
      let buf: Uint8Array = new Uint8Array(0);
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (buf.length === 0) {
          buf = value;
        } else {
          const merged = new Uint8Array(buf.length + value.length);
          merged.set(buf);
          merged.set(value, buf.length);
          buf = merged;
        }
        let off = 0;
        while (buf.length - off >= 5) {
          const dv = new DataView(buf.buffer, buf.byteOffset + off, 5);
          const type = dv.getUint8(0);
          const len = dv.getUint32(1);
          if (buf.length - off - 5 < len) break;
          const payload = buf.subarray(off + 5, off + 5 + len);
          off += 5 + len;
          if (type === 1) {
            try {
              handleEvent(JSON.parse(decoder.decode(payload)) as ServerEvent);
            } catch {
              // ignore malformed event
            }
          } else if (type === 2) {
            onFrame(payload);
          }
        }
        if (off > 0) buf = buf.subarray(off);
      }
    };

    (async () => {
      let attempt = 0;
      while (!ac.signal.aborted) {
        try {
          statusRef.current = "connecting";
          setStatus("connecting");
          const { w, h } = sizeRef.current;
          const res = await fetch(
            `/api/browser/stream?cid=${cid}&w=${w}&h=${h}`,
            { signal: ac.signal, cache: "no-store" },
          );
          if (!res.ok || !res.body) {
            const j = (await res.json().catch(() => null)) as {
              error?: string;
            } | null;
            throw new Error(j?.error ?? `伺服器回應 ${res.status}`);
          }
          statusRef.current = "open";
          setStatus("open");
          setError(null);
          attempt = 0;
          // 連線期間若視窗大小有變,連上後同步一次
          queueRef.current.push({ t: "resize", ...sizeRef.current });
          void flush();
          await readStream(res.body);
        } catch (e) {
          if (ac.signal.aborted) return;
          setError(e instanceof Error ? e.message : String(e));
          statusRef.current = "error";
          setStatus("error");
        }
        if (ac.signal.aborted) return;
        attempt++;
        await sleep(Math.min(6000, 700 * attempt), ac.signal);
      }
    })();

    return () => {
      ac.abort();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [cid, nonce, onFrame, clearCanvas, flush]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);

  return {
    status,
    error,
    tabs,
    activeId,
    downloads,
    info,
    pageFullscreen,
    dialog,
    toast,
    canvasRef,
    sizeRef,
    send,
    setViewportSize,
    retry,
  };
}
