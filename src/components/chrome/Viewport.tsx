"use client";

import {
  useEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  type TouchEvent as ReactTouchEvent,
} from "react";
import type { Cmd } from "@/lib/browser/types";

interface Props {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  kbdRef: RefObject<HTMLTextAreaElement | null>;
  sizeRef: RefObject<{ w: number; h: number }>;
  loading: boolean;
  inputEnabled: boolean;
  send: (cmd: Cmd) => void;
  onResize: (w: number, h: number) => void;
  children?: ReactNode;
}

const mods = (e: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}) =>
  (e.altKey ? 1 : 0) |
  (e.ctrlKey ? 2 : 0) |
  (e.metaKey ? 4 : 0) |
  (e.shiftKey ? 8 : 0);

export default function Viewport({
  canvasRef,
  kbdRef,
  sizeRef,
  loading,
  inputEnabled,
  send,
  onResize,
  children,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);
  const composing = useRef(false);
  const touch = useRef<{
    x: number;
    y: number;
    sx: number;
    sy: number;
    t: number;
    moved: boolean;
  } | null>(null);
  const sendRef = useRef(send);
  const enabledRef = useRef(inputEnabled);

  useEffect(() => {
    sendRef.current = send;
    enabledRef.current = inputEnabled;
  });

  const toPage = (e: { clientX: number; clientY: number }) => {
    const c = canvasRef.current;
    const size = sizeRef.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * size.w) / (r.width || 1),
      y: ((e.clientY - r.top) * size.h) / (r.height || 1),
    };
  };

  // 尺寸變化 → 通知伺服器調整 Chromium 視窗大小
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const report = () => onResize(el.clientWidth, el.clientHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onResize]);

  // 滾輪必須是 non-passive 才能阻止外層頁面捲動
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      if (!enabledRef.current) return;
      e.preventDefault();
      const mult =
        e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? sizeRef.current.h : 1;
      const r = canvas.getBoundingClientRect();
      const size = sizeRef.current;
      sendRef.current({
        t: "mouse",
        k: "wheel",
        x: ((e.clientX - r.left) * size.w) / (r.width || 1),
        y: ((e.clientY - r.top) * size.h) / (r.height || 1),
        dx: e.deltaX * mult,
        dy: e.deltaY * mult,
        m: mods(e),
      });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [canvasRef, sizeRef]);

  // 可輸入時,把鍵盤焦點交給隱藏的輸入框 (支援中文輸入法)
  useEffect(() => {
    if (!inputEnabled) return;
    const ae = document.activeElement;
    if (!ae || ae === document.body) kbdRef.current?.focus({ preventScroll: true });
  }, [inputEnabled, kbdRef]);

  const onMouseDown = (e: ReactMouseEvent) => {
    if (!inputEnabled) return;
    e.preventDefault();
    kbdRef.current?.focus({ preventScroll: true });
    const p = toPage(e);
    send({
      t: "mouse",
      k: "down",
      x: p.x,
      y: p.y,
      b: e.button,
      bs: e.buttons,
      cc: e.detail || 1,
      m: mods(e),
    });
    dragging.current = true;
    const move = (ev: MouseEvent) => {
      const q = toPage(ev);
      sendRef.current({
        t: "mouse",
        k: "move",
        x: q.x,
        y: q.y,
        bs: ev.buttons,
        m: mods(ev),
      });
    };
    const up = (ev: MouseEvent) => {
      const q = toPage(ev);
      sendRef.current({
        t: "mouse",
        k: "up",
        x: q.x,
        y: q.y,
        b: ev.button,
        bs: ev.buttons,
        cc: ev.detail || 1,
        m: mods(ev),
      });
      dragging.current = false;
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const onMouseMove = (e: ReactMouseEvent) => {
    if (!inputEnabled || dragging.current) return;
    const p = toPage(e);
    send({ t: "mouse", k: "move", x: p.x, y: p.y, bs: e.buttons, m: mods(e) });
  };

  // 觸控:點一下 = 點擊,拖曳 = 捲動
  const onTouchStart = (e: ReactTouchEvent) => {
    if (!inputEnabled || e.touches.length !== 1) return;
    const t = e.touches[0];
    touch.current = {
      x: t.clientX,
      y: t.clientY,
      sx: t.clientX,
      sy: t.clientY,
      t: Date.now(),
      moved: false,
    };
  };
  const onTouchMove = (e: ReactTouchEvent) => {
    const st = touch.current;
    if (!st || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = st.x - t.clientX;
    const dy = st.y - t.clientY;
    st.x = t.clientX;
    st.y = t.clientY;
    if (Math.hypot(t.clientX - st.sx, t.clientY - st.sy) > 10) st.moved = true;
    if (st.moved) {
      const p = toPage(t);
      send({ t: "mouse", k: "wheel", x: p.x, y: p.y, dx, dy });
    }
  };
  const onTouchEnd = () => {
    const st = touch.current;
    touch.current = null;
    if (!st || st.moved || Date.now() - st.t > 600) return;
    const p = toPage({ clientX: st.sx, clientY: st.sy });
    send({ t: "mouse", k: "move", x: p.x, y: p.y, bs: 0 });
    send({ t: "mouse", k: "down", x: p.x, y: p.y, b: 0, bs: 1, cc: 1 });
    send({ t: "mouse", k: "up", x: p.x, y: p.y, b: 0, bs: 0, cc: 1 });
    kbdRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const ne = e.nativeEvent;
    if (ne.isComposing || ne.keyCode === 229) return;
    // 貼上交給 paste 事件處理 (才拿得到剪貼簿內容)
    if ((ne.ctrlKey || ne.metaKey) && !ne.altKey && ne.key.toLowerCase() === "v") {
      return;
    }
    e.preventDefault();
    send({
      t: "key",
      k: "down",
      key: ne.key,
      code: ne.code,
      kc: ne.keyCode,
      m: mods(ne),
      rep: ne.repeat,
    });
  };

  const onKeyUp = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const ne = e.nativeEvent;
    if (ne.isComposing || ne.keyCode === 229) return;
    if ((ne.ctrlKey || ne.metaKey) && !ne.altKey && ne.key.toLowerCase() === "v") {
      return;
    }
    e.preventDefault();
    send({
      t: "key",
      k: "up",
      key: ne.key,
      code: ne.code,
      kc: ne.keyCode,
      m: mods(ne),
    });
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    if (text) send({ t: "text", text });
  };

  return (
    <div
      ref={containerRef}
      className="relative min-h-0 flex-1 overflow-hidden bg-white"
    >
      <canvas
        ref={canvasRef}
        width={1280}
        height={720}
        className="absolute inset-0 h-full w-full touch-none select-none"
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onContextMenu={(e) => e.preventDefault()}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      />
      <textarea
        ref={kbdRef}
        aria-label="網頁輸入"
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        tabIndex={-1}
        className="pointer-events-none absolute left-0 top-0 h-px w-px resize-none border-0 p-0 opacity-0 outline-none"
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onPaste={onPaste}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={(e) => {
          composing.current = false;
          if (e.data) send({ t: "text", text: e.data });
          e.currentTarget.value = "";
        }}
        onInput={(e) => {
          if (composing.current) return;
          // 一般按鍵的 keydown 已被攔截;走到這裡的是語音輸入、表情符號、
          // 手機鍵盤等不經過 keydown 的輸入來源
          const ne = e.nativeEvent as InputEvent;
          if (ne.inputType === "insertText" && ne.data) {
            send({ t: "text", text: ne.data });
          } else if (ne.inputType === "deleteContentBackward") {
            send({ t: "key", k: "down", key: "Backspace", code: "Backspace", kc: 8, m: 0 });
            send({ t: "key", k: "up", key: "Backspace", code: "Backspace", kc: 8, m: 0 });
          }
          e.currentTarget.value = "";
        }}
      />
      {loading && <div className="cb-loadbar" />}
      {children}
    </div>
  );
}
