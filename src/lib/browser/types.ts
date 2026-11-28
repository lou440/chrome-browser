// 前後端共用型別與常數

export type InternalPage =
  | "newtab"
  | "history"
  | "bookmarks"
  | "downloads"
  | "version";

export const INTERNAL_PAGES: InternalPage[] = [
  "newtab",
  "history",
  "bookmarks",
  "downloads",
  "version",
];

export interface TabInfo {
  id: string;
  title: string;
  url: string;
  internal: InternalPage | null;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface DownloadInfo {
  id: string;
  filename: string;
  url: string;
  totalBytes: number;
  receivedBytes: number;
  state: "inProgress" | "completed" | "canceled";
  createdAt: number;
}

export type DialogKind = "alert" | "confirm" | "prompt" | "beforeunload";

export type ServerEvent =
  | {
      t: "init";
      tabs: TabInfo[];
      activeId: string;
      downloads: DownloadInfo[];
      version: string;
      userAgent: string;
      pageFullscreen: boolean;
    }
  | { t: "tabs"; tabs: TabInfo[]; activeId: string }
  | { t: "cursor"; cursor: string }
  | { t: "fullscreen"; on: boolean }
  | {
      t: "dialog";
      kind: DialogKind;
      message: string;
      defaultValue: string;
      origin: string;
    }
  | { t: "dialogClosed" }
  | { t: "downloads"; downloads: DownloadInfo[] }
  | { t: "clipboard"; text: string }
  | { t: "toast"; message: string }
  | { t: "ping" };

export type MouseCmd = {
  t: "mouse";
  k: "move" | "down" | "up" | "wheel";
  x: number;
  y: number;
  /** 觸發的按鍵: 0 左 1 中 2 右 */
  b?: number;
  /** 目前按下的按鍵位元遮罩 */
  bs?: number;
  /** 連點次數 */
  cc?: number;
  /** 修飾鍵: alt=1 ctrl=2 meta=4 shift=8 */
  m?: number;
  dx?: number;
  dy?: number;
};

export type KeyCmd = {
  t: "key";
  k: "down" | "up";
  key: string;
  code: string;
  kc: number;
  m: number;
  rep?: boolean;
};

export type Cmd =
  | MouseCmd
  | KeyCmd
  | { t: "text"; text: string }
  | { t: "nav"; input: string }
  | { t: "openFile"; url: string }
  | { t: "internal"; page: InternalPage }
  | { t: "newtab"; input?: string; background?: boolean }
  | { t: "close"; id: string }
  | { t: "closeOthers"; id: string }
  | { t: "closeRight"; id: string }
  | { t: "duplicate"; id: string }
  | { t: "move"; id: string; index: number }
  | { t: "activate"; id: string }
  | { t: "back" }
  | { t: "forward" }
  | { t: "reload"; hard?: boolean }
  | { t: "stop" }
  | { t: "resize"; w: number; h: number }
  | { t: "dialog"; accept: boolean; text?: string }
  | { t: "exitFullscreen" }
  | { t: "dlCancel"; id: string }
  | { t: "dlRemove"; id: string }
  | { t: "dlClear" }
  | { t: "clearData" };

const CID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidCid(cid: unknown): cid is string {
  return typeof cid === "string" && CID_RE.test(cid);
}

export function makeCid(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
