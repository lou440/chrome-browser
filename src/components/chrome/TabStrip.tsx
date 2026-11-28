"use client";

import { useRef, useState } from "react";
import type { Cmd, TabInfo } from "@/lib/browser/types";
import { Icon } from "./icons";
import { PopupMenu, type MenuItem } from "./Menu";
import { Favicon, INTERNAL_ICONS, tabTitle } from "./ui";

export default function TabStrip({
  tabs,
  activeId,
  send,
}: {
  tabs: TabInfo[];
  activeId: string;
  send: (cmd: Cmd) => void;
}) {
  const dragId = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(
    null,
  );

  const menuItems = (id: string): MenuItem[] => {
    const i = tabs.findIndex((t) => t.id === id);
    return [
      { label: "新分頁", shortcut: "Ctrl+T", onClick: () => send({ t: "newtab" }) },
      { divider: true },
      {
        label: "重新載入",
        shortcut: "Ctrl+R",
        onClick: () => {
          send({ t: "activate", id });
          send({ t: "reload" });
        },
      },
      { label: "複製", onClick: () => send({ t: "duplicate", id }) },
      { divider: true },
      { label: "關閉", shortcut: "Ctrl+W", onClick: () => send({ t: "close", id }) },
      {
        label: "關閉其他分頁",
        disabled: tabs.length < 2,
        onClick: () => send({ t: "closeOthers", id }),
      },
      {
        label: "關閉右側分頁",
        disabled: i < 0 || i >= tabs.length - 1,
        onClick: () => send({ t: "closeRight", id }),
      },
    ];
  };

  return (
    <div className="flex h-[41px] shrink-0 select-none items-end bg-[#202124] pl-2 pr-2 pt-[7px]">
      <div className="flex min-w-0 max-w-[calc(100%-44px)] flex-1 items-end">
        {tabs.map((tab, i) => {
          const active = tab.id === activeId;
          const title = tabTitle(tab);
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              title={title}
              draggable
              className={`cb-tab group ${active ? "cb-tab-active" : ""}`}
              style={{ flex: "1 1 0", maxWidth: 240, minWidth: 0 }}
              onDragStart={(e) => {
                dragId.current = tab.id;
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", tab.id);
              }}
              onDragOver={(e) => {
                if (dragId.current) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const id = dragId.current;
                dragId.current = null;
                if (id && id !== tab.id) send({ t: "move", id, index: i });
              }}
              onDragEnd={() => {
                dragId.current = null;
              }}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  send({ t: "close", id: tab.id });
                } else if (e.button === 0 && !active) {
                  send({ t: "activate", id: tab.id });
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, id: tab.id });
              }}
            >
              {!active && <span className="cb-tab-sep" />}
              <div className="flex h-full min-w-0 items-center gap-2 pl-3 pr-1.5">
                {tab.loading ? (
                  <span className="cb-spinner shrink-0" />
                ) : tab.internal ? (
                  <Icon
                    name={INTERNAL_ICONS[tab.internal]}
                    size={16}
                    className="shrink-0 text-[#9aa0a6]"
                  />
                ) : (
                  <Favicon url={tab.url} />
                )}
                <span
                  className={`min-w-0 flex-1 truncate text-[12px] ${
                    active ? "text-[#e8eaed]" : "text-[#9aa0a6]"
                  }`}
                >
                  {title}
                </span>
                <button
                  aria-label="關閉分頁"
                  className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/15 ${
                    active ? "" : "hidden group-hover:flex"
                  }`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    send({ t: "close", id: tab.id });
                  }}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            </div>
          );
        })}
        <button
          aria-label="新分頁"
          title="新分頁 (Ctrl+T)"
          className="ml-1 mb-[5px] flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/10"
          onClick={() => send({ t: "newtab" })}
        >
          <Icon name="add" size={18} />
        </button>
      </div>
      {menu && (
        <PopupMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.id)}
          onClose={() => setMenu(null)}
          width={230}
        />
      )}
    </div>
  );
}
