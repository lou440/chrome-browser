"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./icons";

export interface MenuItem {
  label?: string;
  shortcut?: string;
  icon?: IconName;
  checked?: boolean;
  disabled?: boolean;
  divider?: boolean;
  onClick?: () => void;
}

export function PopupMenu({
  x,
  y,
  items,
  onClose,
  width = 260,
  alignRight = false,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
  width?: number;
  alignRight?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: alignRight ? x - width : x, top: y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let left = alignRight ? x - width : x;
    let top = y;
    left = Math.max(8, Math.min(left, window.innerWidth - r.width - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - r.height - 8));
    setPos({ left, top });
  }, [x, y, width, alignRight, items.length]);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-[100] rounded-lg border border-white/10 bg-[#292a2d] py-2 text-[13px] text-[#e8eaed] shadow-[0_4px_16px_rgba(0,0,0,0.5)]"
      style={{ left: pos.left, top: pos.top, width }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it, i) =>
        it.divider ? (
          <div key={i} className="my-2 h-px bg-white/10" />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={it.disabled}
            className="flex h-8 w-full items-center gap-3 px-4 text-left hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent"
            onClick={() => {
              onClose();
              it.onClick?.();
            }}
          >
            <span className="flex w-[18px] justify-center text-[#9aa0a6]">
              {it.checked ? (
                <Icon name="check" size={16} />
              ) : it.icon ? (
                <Icon name={it.icon} size={18} />
              ) : null}
            </span>
            <span className="flex-1 truncate">{it.label}</span>
            {it.shortcut && (
              <span className="text-[12px] text-[#9aa0a6]">{it.shortcut}</span>
            )}
          </button>
        ),
      )}
    </div>
  );
}
