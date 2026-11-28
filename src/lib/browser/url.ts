import { INTERNAL_PAGES, type InternalPage } from "./types";

export const SEARCH_URL = "https://www.google.com/search?q=";

export type Resolved =
  | { kind: "internal"; page: InternalPage }
  | { kind: "url"; url: string }
  | { kind: "blocked"; reason: string };

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
const HOST_RE =
  /^(?:[a-z0-9\u00a1-\uffff](?:[a-z0-9\u00a1-\uffff-]*[a-z0-9\u00a1-\uffff])?\.)+(?:[a-z\u00a1-\uffff]{2,}|xn--[a-z0-9-]+)$/i;

/** 是否為內網 / 本機位址 (避免伺服器端瀏覽器被拿來探測內部網路) */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".lan"))
    return true;
  if (h === "metadata.google.internal") return true;
  if (IPV4_RE.test(h)) {
    const [a, b] = h.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    if (/^f[cd]/.test(h) || /^fe[89ab]/.test(h)) return true;
    if (h.startsWith("::ffff:")) return true;
  }
  return false;
}

export function allowPrivateNetwork(): boolean {
  return (
    typeof process !== "undefined" &&
    process.env?.ALLOW_PRIVATE_NETWORK === "1"
  );
}

/** 檢查最終要載入的網址是否允許 */
export function checkUrl(url: string): { ok: true } | { ok: false; reason: string } {
  if (url === "about:blank") return { ok: true };
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, reason: "網址格式不正確" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, reason: `不支援的通訊協定:${u.protocol}` };
  }
  // 只放行本機 Chromium 讀取「使用者開啟的檔案」這個路徑,
  // 其他內部位址一律擋掉,避免網站利用伺服器上的瀏覽器探測內網。
  const isSelfFile =
    ["127.0.0.1", "localhost", "[::1]", "::1"].includes(u.hostname) &&
    u.pathname.startsWith("/api/files/");
  if (!allowPrivateNetwork() && !isSelfFile && isPrivateHost(u.hostname)) {
    return { ok: false, reason: "基於安全考量,無法開啟內部網路或本機位址" };
  }
  return { ok: true };
}

/** 將網址列輸入轉成實際網址、內部頁面或 Google 搜尋 */
export function resolveInput(raw: string): Resolved | null {
  const input = raw.trim();
  if (!input) return null;

  const internal = /^chrome:\/\/([a-z-]+)\/?$/i.exec(input);
  if (internal) {
    const name = internal[1].toLowerCase();
    const page = (name === "new-tab-page" ? "newtab" : name) as InternalPage;
    if (INTERNAL_PAGES.includes(page)) return { kind: "internal", page };
    return { kind: "internal", page: "newtab" };
  }
  if (/^about:blank$/i.test(input)) return { kind: "url", url: "about:blank" };

  let url: string | null = null;
  if (/^https?:\/\//i.test(input)) {
    url = input;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(input) && !/^[^\s/]+:\d+(\/|$)/.test(input)) {
    // javascript: / file: / data: 等其他協定一律不直接開啟,改成搜尋
    if (/^(javascript|file|data|view-source|blob|ftp|chrome|about):/i.test(input)) {
      return { kind: "blocked", reason: "不支援的通訊協定" };
    }
  }

  if (!url && !/\s/.test(input)) {
    const hostPart = input.split(/[/?#]/)[0];
    const hostOnly = hostPart.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    if (
      hostOnly.toLowerCase() === "localhost" ||
      IPV4_RE.test(hostOnly) ||
      hostOnly.includes(":") ||
      HOST_RE.test(hostOnly)
    ) {
      const plain =
        hostOnly.toLowerCase() === "localhost" || IPV4_RE.test(hostOnly);
      url = (plain ? "http://" : "https://") + input;
    }
  }

  if (!url) url = SEARCH_URL + encodeURIComponent(input);

  const verdict = checkUrl(url);
  if (!verdict.ok) return { kind: "blocked", reason: verdict.reason };
  return { kind: "url", url };
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

export function faviconUrl(url: string): string | null {
  const host = hostOf(url);
  if (!host) return null;
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`;
}

export function internalUrl(page: InternalPage): string {
  return page === "newtab" ? "" : `chrome://${page}`;
}

const FILE_PATH_RE = /^\/api\/files\/([0-9a-f-]{36})(?:\/([^/?#]*))?$/i;

/** 使用者開啟的本機檔案網址 → 顯示用的檔名 */
export function fileLabel(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const m = FILE_PATH_RE.exec(u.pathname);
  if (!m) return null;
  if (!isLoopbackHost(u.hostname)) return null;
  try {
    return m[2] ? decodeURIComponent(m[2]) || "檔案" : "檔案";
  } catch {
    return "檔案";
  }
}

function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}
