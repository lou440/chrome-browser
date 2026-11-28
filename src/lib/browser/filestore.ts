import { randomUUID } from "node:crypto";

/** 使用者透過「開啟檔案」送上來的檔案暫存區 (記憶體,短暫保留) */
export interface StoredFile {
  buf: Buffer;
  name: string;
  mime: string;
  at: number;
}

const g = globalThis as unknown as {
  __cbFiles?: Map<string, StoredFile>;
};

export const fileStore = (g.__cbFiles ??= new Map());

export const MAX_FILE_BYTES = 6 * 1024 * 1024;
export const MAX_FILES = 8;
export const FILE_TTL_MS = 10 * 60_000;

function sweep() {
  const now = Date.now();
  for (const [id, f] of fileStore) {
    if (now - f.at > FILE_TTL_MS) fileStore.delete(id);
  }
  while (fileStore.size >= MAX_FILES) {
    const oldest = fileStore.keys().next().value;
    if (!oldest) break;
    fileStore.delete(oldest);
  }
}

export function putFile(name: string, mime: string, buf: Buffer): string {
  sweep();
  const id = randomUUID();
  fileStore.set(id, { buf, name, mime, at: Date.now() });
  return id;
}

/**
 * 依副檔名決定 MIME。瀏覽器對原始碼類檔案 (py、c、go…) 通常回報空字串或
 * application/octet-stream,若照送的話 Chromium 只會把它當成下載而不是顯示。
 */
const EXT_MIME: Record<string, string> = {
  html: "text/html", htm: "text/html", xhtml: "text/html",
  txt: "text/plain", text: "text/plain", log: "text/plain", md: "text/plain",
  markdown: "text/plain", csv: "text/plain", tsv: "text/plain",
  yaml: "text/plain", yml: "text/plain", toml: "text/plain", ini: "text/plain",
  conf: "text/plain", cfg: "text/plain", env: "text/plain", properties: "text/plain",
  srt: "text/plain", vtt: "text/plain", ass: "text/plain", sub: "text/plain",
  css: "text/css", scss: "text/plain", less: "text/plain",
  js: "text/javascript", mjs: "text/javascript", cjs: "text/javascript",
  ts: "text/plain", tsx: "text/plain", jsx: "text/plain", vue: "text/plain",
  svelte: "text/plain", json: "application/json",
  xml: "text/xml", xsl: "text/xml", rss: "text/xml", svg: "image/svg+xml",
  py: "text/plain", rb: "text/plain", go: "text/plain", rs: "text/plain",
  java: "text/plain", c: "text/plain", cc: "text/plain", cpp: "text/plain",
  h: "text/plain", hpp: "text/plain", cs: "text/plain", php: "text/plain",
  pl: "text/plain", lua: "text/plain", sh: "text/plain", bash: "text/plain",
  zsh: "text/plain", bat: "text/plain", cmd: "text/plain", ps1: "text/plain",
  sql: "text/plain", r: "text/plain", swift: "text/plain", kt: "text/plain",
  scala: "text/plain", dart: "text/plain", ex: "text/plain", exs: "text/plain",
  erl: "text/plain", hs: "text/plain", ml: "text/plain", clj: "text/plain",
  zig: "text/plain", makefile: "text/plain", dockerfile: "text/plain",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", bmp: "image/bmp", ico: "image/x-icon", avif: "image/avif",
  pdf: "application/pdf", rtf: "application/rtf",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4",
  mp4: "video/mp4", webm: "video/webm",
};

export function mimeFor(name: string, clientMime: string): string {
  const m = (clientMime || "").toLowerCase().split(";")[0].trim();
  if (m && m !== "application/octet-stream" && m !== "application/x-unknown-content-type") {
    return m;
  }
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return EXT_MIME[ext] ?? "application/octet-stream";
}

/** 偵測檔案編碼;沒有宣告時明確標示,避免 Chromium 依伺服器語系猜錯而變成亂碼 */
export function sniffCharset(buf: Buffer, mime: string): string | null {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return "utf-8";
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return "utf-16le";
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return "utf-16be";

  const head = buf.subarray(0, 4096).toString("latin1");
  const lower = head.toLowerCase();
  if (mime === "text/html") {
    const m =
      /<meta[^>]*charset\s*=\s*["']?\s*([\w-]+)/i.exec(head) ??
      /charset\s*=\s*["']?\s*([\w-]+)/i.exec(head);
    if (m) return m[1].toLowerCase();
  }
  if (mime === "text/xml" || mime === "application/xml" || mime.endsWith("+xml")) {
    const m = /<\?xml[^>]*encoding\s*=\s*["']\s*([\w-]+)/i.exec(head);
    if (m) return m[1].toLowerCase();
  }

  const textual =
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/javascript" ||
    mime === "text/javascript" ||
    mime.endsWith("+xml");
  if (!textual) return null;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return "utf-8";
  } catch {
    return "windows-1252";
  }
}

export function getFile(id: string): StoredFile | undefined {
  const f = fileStore.get(id);
  if (!f) return undefined;
  if (Date.now() - f.at > FILE_TTL_MS) {
    fileStore.delete(id);
    return undefined;
  }
  return f;
}
