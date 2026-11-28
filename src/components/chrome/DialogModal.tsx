"use client";

import { useEffect, useRef, useState } from "react";

export default function DialogModal({
  kind,
  heading,
  message,
  defaultValue = "",
  okLabel = "確定",
  onAccept,
  onDismiss,
}: {
  kind: "alert" | "confirm" | "prompt" | "beforeunload";
  heading: string;
  message: string;
  defaultValue?: string;
  okLabel?: string;
  onAccept: (text?: string) => void;
  onDismiss: () => void;
}) {
  const [value, setValue] = useState(defaultValue);
  const okRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (kind !== "prompt") okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [kind, onDismiss]);

  return (
    <div className="absolute inset-0 z-40 flex items-start justify-center bg-black/30 pt-6">
      <div
        role="dialog"
        aria-modal="true"
        className="w-[440px] max-w-[92%] rounded-2xl border border-white/10 bg-[#292a2d] p-5 text-[#e8eaed] shadow-[0_8px_32px_rgba(0,0,0,0.6)]"
      >
        <div className="mb-3 text-[15px] font-medium">{heading}</div>
        <div className="mb-4 max-h-[40vh] overflow-auto whitespace-pre-wrap break-words text-[13px] text-[#bdc1c6]">
          {message}
        </div>
        {kind === "prompt" && (
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onAccept(value);
            }}
            onFocus={(e) => e.currentTarget.select()}
            className="mb-4 h-9 w-full rounded border border-[#5f6368] bg-[#202124] px-2 text-[13px] outline-none focus:border-[#8ab4f8]"
          />
        )}
        <div className="flex justify-end gap-2">
          {kind !== "alert" && (
            <button
              className="rounded-full px-4 py-1.5 text-[13px] text-[#8ab4f8] hover:bg-white/10"
              onClick={onDismiss}
            >
              取消
            </button>
          )}
          <button
            ref={okRef}
            className="rounded-full bg-[#8ab4f8] px-5 py-1.5 text-[13px] font-medium text-[#202124] hover:bg-[#aecbfa]"
            onClick={() => onAccept(kind === "prompt" ? value : undefined)}
          >
            {okLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
