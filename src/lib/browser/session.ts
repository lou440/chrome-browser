import fs from "node:fs";
import path from "node:path";
import type {
  Browser,
  CDPSession,
  Dialog,
  Page,
  Protocol,
  Target,
} from "puppeteer-core";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { downloads as downloadsTable, history as historyTable } from "@/db/schema";
import {
  ACCEPT_LANGUAGE,
  downloadsDir,
  launchBrowser,
  profileDir,
  uaMetadata,
  userAgentFor,
} from "./chromium";
import type {
  Cmd,
  DialogKind,
  DownloadInfo,
  InternalPage,
  KeyCmd,
  MouseCmd,
  ServerEvent,
  TabInfo,
} from "./types";
import { INTERNAL_PAGES } from "./types";
import { checkUrl, fileLabel, hostOf, resolveInput } from "./url";

const MSG_JSON = 1;
const MSG_FRAME = 2;

const FPS = Math.min(60, Math.max(5, Number(process.env.SCREENCAST_FPS) || 30));
const QUALITY = Math.min(95, Math.max(20, Number(process.env.SCREENCAST_QUALITY) || 48));
const IDLE_MS = (Number(process.env.BROWSER_IDLE_MINUTES) || 20) * 60_000;
const MAX_SESSIONS = Math.max(1, Number(process.env.MAX_BROWSER_SESSIONS) || 4);
const MAX_RESTORE_TABS = 8;
const MAX_TABS = 30;

const CURSORS = new Set([
  "default", "pointer", "text", "wait", "help", "move", "not-allowed", "grab",
  "grabbing", "crosshair", "progress", "cell", "vertical-text", "alias", "copy",
  "no-drop", "all-scroll", "col-resize", "row-resize", "n-resize", "e-resize",
  "s-resize", "w-resize", "ne-resize", "nw-resize", "se-resize", "sw-resize",
  "ew-resize", "ns-resize", "nesw-resize", "nwse-resize", "context-menu",
  "zoom-in", "zoom-out", "none",
]);

/** 注入每個頁面的橋接腳本:回報游標樣式、標題變化、全螢幕狀態 */
const BRIDGE_SOURCE = `(() => {
  if (window.__cbInit) return;
  try { Object.defineProperty(window, '__cbInit', { value: true }); } catch (e) { return; }
  const isTop = window === window.top;
  const send = (o) => { try { if (window.__cbBridge) window.__cbBridge(JSON.stringify(o)); } catch (e) {} };
  let lastCursor = '';
  let lastMove = 0;
  document.addEventListener('mousemove', (e) => {
    const now = Date.now();
    if (now - lastMove < 40) return;
    lastMove = now;
    const t = e.target;
    if (!t || t.nodeType !== 1) return;
    let c = 'auto';
    try { c = getComputedStyle(t).cursor || 'auto'; } catch (err) {}
    if (c.indexOf(',') !== -1) c = c.split(',').pop().trim();
    if (c === 'auto') {
      if (t.closest && t.closest('a[href]')) c = 'pointer';
      else if (t.isContentEditable || t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && /^(text|search|email|url|tel|password|number)$/i.test(t.type || 'text'))) c = 'text';
      else {
        let hasText = false;
        for (const n of t.childNodes) { if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) { hasText = true; break; } }
        c = hasText ? 'text' : 'default';
      }
    }
    if (c !== lastCursor) { lastCursor = c; send({ t: 'cursor', v: c }); }
  }, { capture: true, passive: true });
  document.addEventListener('fullscreenchange', () => send({ t: 'fs', on: !!document.fullscreenElement }), true);
  if (isTop) {
    let lastTitle = null;
    const tick = () => { const t = document.title; if (t !== lastTitle) { lastTitle = t; send({ t: 'title', v: t }); } };
    setInterval(tick, 700);
    document.addEventListener('DOMContentLoaded', tick);
    window.addEventListener('load', tick);
  }
})();`;

const SELECTION_SOURCE = `(() => {
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && typeof a.selectionStart === 'number' && a.selectionStart !== a.selectionEnd) {
    return a.value.substring(a.selectionStart, a.selectionEnd);
  }
  return String(window.getSelection ? window.getSelection() : '');
})()`;

interface Subscriber {
  controller: ReadableStreamDefaultController<Uint8Array>;
  pending: Uint8Array | null;
  closed: boolean;
}

interface Tab {
  id: string;
  page: Page;
  cdp: CDPSession;
  mainFrameId: string;
  title: string;
  url: string;
  pendingUrl: string | null;
  internal: InternalPage | null;
  /** 使用者開啟的本機檔案,顯示用檔名 */
  fileLabel: string | null;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  casting: boolean;
  lastFrame: Uint8Array | null;
  frameAt: number;
  lastAckAt: number;
  vp: { w: number; h: number };
  dialog: Dialog | null;
  histTimer: ReturnType<typeof setTimeout> | null;
  histId: number | null;
  histTitleAt: number;
  closed: boolean;
}

function pack(type: number, payload: Uint8Array): Uint8Array {
  const out = Buffer.allocUnsafe(5 + payload.length);
  out[0] = type;
  out.writeUInt32BE(payload.length, 1);
  out.set(payload, 5);
  return out;
}

const num = (v: unknown, d = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : d;

function sanitizeFilename(name: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim();
  return (cleaned || "download").slice(0, 200);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(undefined), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(undefined);
      },
    );
  });
}

export class BrowserSession {
  readonly cid: string;
  private browser!: Browser;
  private bcdp: CDPSession | null = null;
  private tabs: Tab[] = [];
  private pageSet = new Set<Page>();
  private activeId = "";
  private seq = 0;
  private creating = 0;
  private subs = new Set<Subscriber>();
  private viewport = { w: 1280, h: 720 };
  private downloadMap = new Map<string, DownloadInfo>();
  private pageFullscreen = false;
  private version = "";
  private userAgent = "";
  private major = 130;
  private fullVersion = "130.0.0.0";
  private queue: Promise<void> = Promise.resolve();
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dlTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  lastActive = Date.now();
  closed = false;
  onDispose: (() => void) | null = null;

  constructor(cid: string) {
    this.cid = cid;
  }

  get subscriberCount() {
    return this.subs.size;
  }

  private get active(): Tab | undefined {
    return this.tabs.find((t) => t.id === this.activeId);
  }

  // ───────────────────────── 啟動 / 結束 ─────────────────────────

  async start(w: number, h: number) {
    this.viewport = { w, h };
    fs.mkdirSync(downloadsDir(this.cid), { recursive: true });
    await this.loadDownloads();

    const launched = await launchBrowser(profileDir(this.cid));
    this.browser = launched.browser;
    this.major = launched.major;
    this.fullVersion = launched.fullVersion;
    this.userAgent = launched.userAgent;
    this.version = `Chromium ${launched.fullVersion}`;

    this.browser.on("disconnected", () => {
      void this.dispose();
    });
    this.browser.on("targetcreated", (t) => {
      void this.onTargetCreated(t);
    });

    // 下載:由 Chromium 真的下載到伺服器,再提供給使用者取回
    try {
      this.bcdp = await this.browser.target().createCDPSession();
      await this.bcdp.send("Browser.setDownloadBehavior", {
        behavior: "allowAndName",
        downloadPath: downloadsDir(this.cid),
        eventsEnabled: true,
      });
      this.bcdp.on("Browser.downloadWillBegin", (e) => this.onDownloadBegin(e));
      this.bcdp.on("Browser.downloadProgress", (e) => this.onDownloadProgress(e));
    } catch (err) {
      console.error("[browser] download setup failed", err);
    }

    // 還原上次開啟的分頁
    const saved = this.readSaved();
    const initialPages = await this.browser.pages();
    const first = initialPages[0];
    if (saved && saved.tabs.length > 0) {
      const list = saved.tabs.slice(0, MAX_RESTORE_TABS);
      let activeIndex = Math.min(Math.max(0, saved.active), list.length - 1);
      const created: Tab[] = [];
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const tab = await this.createTab({
          page: i === 0 ? first : undefined,
          internal: item.internal,
          url: item.internal ? undefined : item.url,
        });
        created.push(tab);
      }
      if (activeIndex >= created.length) activeIndex = 0;
      await this.activate(created[activeIndex].id);
    } else {
      await this.createTab({ page: first, internal: "newtab", activate: true });
    }

    this.pingTimer = setInterval(() => {
      this.emit({ t: "ping" });
      if (
        this.subs.size === 0 &&
        Date.now() - this.lastActive > IDLE_MS
      ) {
        void this.dispose();
      }
    }, 10_000);
  }

  async dispose() {
    if (this.closed) return;
    this.closed = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.changeTimer) clearTimeout(this.changeTimer);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.dlTimer) clearTimeout(this.dlTimer);
    this.saveNow();
    for (const t of this.tabs) {
      if (t.histTimer) clearTimeout(t.histTimer);
    }
    for (const s of this.subs) {
      s.closed = true;
      try {
        s.controller.close();
      } catch {
        // ignore
      }
    }
    this.subs.clear();
    this.onDispose?.();
    try {
      await withTimeout(this.browser?.close(), 8000);
    } catch {
      // ignore
    }
    try {
      this.browser?.process()?.kill("SIGKILL");
    } catch {
      // ignore
    }
  }

  // ───────────────────────── 串流 ─────────────────────────

  subscribe(
    controller: ReadableStreamDefaultController<Uint8Array>,
    w: number,
    h: number,
  ): Subscriber {
    const sub: Subscriber = { controller, pending: null, closed: false };
    this.subs.add(sub);
    this.lastActive = Date.now();
    this.write(
      sub,
      this.jsonChunk({
        t: "init",
        tabs: this.tabInfos(),
        activeId: this.activeId,
        downloads: this.downloadList(),
        version: this.version,
        userAgent: this.userAgent,
        pageFullscreen: this.pageFullscreen,
      }),
      false,
    );
    const tab = this.active;
    if (tab?.dialog) {
      this.write(sub, this.dialogChunk(tab.dialog, tab), false);
    }
    if (tab?.lastFrame) this.write(sub, tab.lastFrame, false);
    if (this.viewport.w !== w || this.viewport.h !== h) {
      this.enqueue([{ t: "resize", w, h }]);
    } else {
      void this.ensureCasting();
    }
    return sub;
  }

  unsubscribe(sub: Subscriber) {
    sub.closed = true;
    this.subs.delete(sub);
    this.lastActive = Date.now();
    if (this.subs.size === 0) {
      const tab = this.active;
      if (tab) void this.stopCast(tab);
    }
  }

  flush(sub: Subscriber) {
    if (sub.closed || !sub.pending) return;
    const chunk = sub.pending;
    sub.pending = null;
    this.write(sub, chunk, true);
  }

  private write(sub: Subscriber, chunk: Uint8Array, droppable: boolean) {
    if (sub.closed) return;
    try {
      if (droppable && (sub.controller.desiredSize ?? 1) <= 0) {
        sub.pending = chunk; // 用戶端來不及處理時只保留最新一張畫面
        return;
      }
      sub.controller.enqueue(chunk);
    } catch {
      sub.closed = true;
      this.subs.delete(sub);
    }
  }

  private jsonChunk(ev: ServerEvent): Uint8Array {
    return pack(MSG_JSON, Buffer.from(JSON.stringify(ev)));
  }

  private emit(ev: ServerEvent) {
    if (this.subs.size === 0) return;
    const chunk = this.jsonChunk(ev);
    for (const s of this.subs) this.write(s, chunk, false);
  }

  private broadcastFrame(chunk: Uint8Array) {
    for (const s of this.subs) this.write(s, chunk, true);
  }

  private dialogChunk(d: Dialog, tab: Tab): Uint8Array {
    return this.jsonChunk({
      t: "dialog",
      kind: d.type() as DialogKind,
      message: d.message(),
      defaultValue: d.defaultValue(),
      origin: hostOf(tab.url),
    });
  }

  private toast(message: string) {
    this.emit({ t: "toast", message });
  }

  // ───────────────────────── 分頁狀態 ─────────────────────────

  private tabInfos(): TabInfo[] {
    return this.tabs.map((t) => ({
      id: t.id,
      title: t.title || t.fileLabel || "",
      url: t.pendingUrl ?? t.url,
      internal: t.internal,
      loading: t.loading,
      canGoBack: t.canGoBack,
      canGoForward: t.canGoForward,
    }));
  }

  private changed(immediate = false) {
    if (this.closed) return;
    const fire = () => {
      this.changeTimer = null;
      this.emit({ t: "tabs", tabs: this.tabInfos(), activeId: this.activeId });
      this.scheduleSave();
    };
    if (immediate) {
      if (this.changeTimer) clearTimeout(this.changeTimer);
      fire();
      return;
    }
    if (this.changeTimer) return;
    this.changeTimer = setTimeout(fire, 30);
  }

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 1500);
  }

  private saveNow() {
    try {
      const tabs = this.tabs.map((t) => ({
        url: t.internal ? "about:blank" : t.pendingUrl ?? t.url,
        internal: t.internal,
      }));
      const active = Math.max(
        0,
        this.tabs.findIndex((t) => t.id === this.activeId),
      );
      fs.mkdirSync(profileDir(this.cid), { recursive: true });
      fs.writeFileSync(
        path.join(profileDir(this.cid), "tabs.json"),
        JSON.stringify({ active, tabs }),
      );
    } catch {
      // ignore
    }
  }

  private readSaved(): {
    active: number;
    tabs: { url: string; internal: InternalPage | null }[];
  } | null {
    try {
      const raw = JSON.parse(
        fs.readFileSync(path.join(profileDir(this.cid), "tabs.json"), "utf8"),
      );
      if (!raw || !Array.isArray(raw.tabs)) return null;
      const tabs = (raw.tabs as { url?: unknown; internal?: unknown }[])
        .map((t) => ({
          url: typeof t.url === "string" ? t.url : "about:blank",
          internal: INTERNAL_PAGES.includes(t.internal as InternalPage)
            ? (t.internal as InternalPage)
            : null,
        }))
        .filter((t) => t.internal || checkUrl(t.url).ok);
      return { active: num(raw.active), tabs };
    } catch {
      return null;
    }
  }

  // ───────────────────────── 建立 / 關閉分頁 ─────────────────────────

  private async onTargetCreated(target: Target) {
    if (this.closed || target.type() !== "page") return;
    const opener = target.opener();
    if (!opener && this.creating > 0) return; // 由我們自己建立的分頁
    try {
      const page = await target.page();
      if (!page || this.pageSet.has(page)) return;
      let openerTab: Tab | undefined;
      if (opener) {
        const op = await opener.page().catch(() => null);
        if (op) openerTab = this.tabs.find((t) => t.page === op);
      }
      if (this.tabs.length >= MAX_TABS) {
        await page.close().catch(() => undefined);
        return;
      }
      await this.createTab({ page, popupOf: openerTab, activate: true });
    } catch {
      // ignore
    }
  }

  private async createTab(o: {
    page?: Page;
    url?: string;
    internal?: InternalPage | null;
    activate?: boolean;
    popupOf?: Tab;
  }): Promise<Tab> {
    let page = o.page;
    if (!page) {
      this.creating++;
      try {
        page = await this.browser.newPage();
      } finally {
        this.creating--;
      }
    }
    const tab = await this.registerPage(page, o.popupOf);
    if (o.internal !== undefined) tab.internal = o.internal;
    if (o.url) this.go(tab, o.url);
    if (o.activate) await this.activate(tab.id);
    else this.changed();
    return tab;
  }

  private async registerPage(page: Page, popupOf?: Tab): Promise<Tab> {
    const existing = this.tabs.find((t) => t.page === page);
    if (existing) return existing;
    this.pageSet.add(page);

    const cdp = await page.createCDPSession();
    const info = await cdp.send("Target.getTargetInfo");
    const tab: Tab = {
      id: `t${++this.seq}`,
      page,
      cdp,
      mainFrameId: info.targetInfo.targetId,
      title: "",
      url: "about:blank",
      pendingUrl: null,
      internal: null,
      fileLabel: null,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      casting: false,
      lastFrame: null,
      frameAt: 0,
      lastAckAt: 0,
      vp: { w: 0, h: 0 },
      dialog: null,
      histTimer: null,
      histId: null,
      histTitleAt: 0,
      closed: false,
    };

    if (popupOf) {
      const i = this.tabs.indexOf(popupOf);
      this.tabs.splice(i >= 0 ? i + 1 : this.tabs.length, 0, tab);
    } else {
      this.tabs.push(tab);
    }

    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) void this.refreshNav(tab);
    });
    page.on("dialog", (d) => this.onDialog(tab, d));
    page.on("close", () => {
      void this.removeTab(tab, false);
    });
    page.on("error", () => {
      this.toast("這個分頁已當機,正在重新載入…");
      page.reload().catch(() => undefined);
    });
    cdp.on("Page.frameStartedLoading", (e) => {
      if (e.frameId !== tab.mainFrameId) return;
      tab.loading = true;
      this.changed();
    });
    cdp.on("Page.frameStoppedLoading", (e) => {
      if (e.frameId !== tab.mainFrameId) return;
      tab.loading = false;
      tab.pendingUrl = null;
      void this.refreshNav(tab).then(() => this.changed());
    });
    cdp.on("Page.navigatedWithinDocument", (e) => {
      if (e.frameId === tab.mainFrameId) void this.refreshNav(tab);
    });
    cdp.on("Page.screencastFrame", (e) => this.onScreencastFrame(tab, e));

    await page
      .exposeFunction("__cbBridge", (raw: string) => this.onBridge(tab, raw))
      .catch(() => undefined);

    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Emulation.setUserAgentOverride", {
        userAgent: userAgentFor(this.major),
        acceptLanguage: ACCEPT_LANGUAGE,
        platform: "Win32",
        userAgentMetadata: uaMetadata(this.major, this.fullVersion),
      }),
      cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }),
      page.evaluateOnNewDocument(BRIDGE_SOURCE),
    ]).catch((err) => console.error("[browser] page setup failed", err));
    await this.applyViewport(tab);
    page.evaluate(BRIDGE_SOURCE).catch(() => undefined);
    await this.refreshNav(tab);
    return tab;
  }

  private async removeTab(tab: Tab, closePage: boolean) {
    if (tab.closed) return;
    tab.closed = true;
    if (tab.histTimer) clearTimeout(tab.histTimer);
    const idx = this.tabs.indexOf(tab);
    if (idx < 0) return;
    const wasActive = this.activeId === tab.id;

    if (this.tabs.length === 1 && !this.closed) {
      // 最後一個分頁:先開新分頁再關掉舊的,避免瀏覽器沒有任何分頁
      try {
        await this.createTab({ internal: "newtab", activate: true });
      } catch {
        // ignore
      }
    }
    const i2 = this.tabs.indexOf(tab);
    if (i2 >= 0) this.tabs.splice(i2, 1);
    this.pageSet.delete(tab.page);
    if (closePage) {
      await withTimeout(tab.page.close({ runBeforeUnload: false }), 5000);
    }
    if (wasActive && this.tabs.length > 0 && !this.closed) {
      const next = this.tabs[Math.min(i2, this.tabs.length - 1)];
      await this.activate(next.id);
    }
    this.changed(true);
  }

  private async activate(id: string) {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab || tab.closed) return;
    const prev = this.active;
    if (prev && prev !== tab) await this.stopCast(prev);
    const switched = this.activeId !== id;
    this.activeId = id;
    if (switched && this.pageFullscreen) {
      this.pageFullscreen = false;
      this.emit({ t: "fullscreen", on: false });
    }
    tab.page.bringToFront().catch(() => undefined);
    this.changed(true);
    if (tab.lastFrame) this.broadcastFrame(tab.lastFrame);
    if (tab.dialog) {
      this.emit({
        t: "dialog",
        kind: tab.dialog.type() as DialogKind,
        message: tab.dialog.message(),
        defaultValue: tab.dialog.defaultValue(),
        origin: hostOf(tab.url),
      });
    }
    await this.ensureCasting();
  }

  // ───────────────────────── 畫面串流 ─────────────────────────

  private async applyViewport(tab: Tab): Promise<boolean> {
    const { w, h } = this.viewport;
    if (tab.vp.w === w && tab.vp.h === h) return false;
    tab.vp = { w, h };
    await tab.cdp
      .send("Emulation.setDeviceMetricsOverride", {
        width: w,
        height: h,
        deviceScaleFactor: 1,
        mobile: false,
      })
      .catch(() => undefined);
    return true;
  }

  private async ensureCasting() {
    const tab = this.active;
    if (!tab || tab.closed) return;
    if (this.subs.size === 0) {
      await this.stopCast(tab);
      return;
    }
    await this.applyViewport(tab);
    await this.startCast(tab);
  }

  private async startCast(tab: Tab) {
    if (tab.casting) return;
    tab.casting = true;
    const started = Date.now();
    try {
      await tab.cdp.send("Page.startScreencast", {
        format: "jpeg",
        quality: QUALITY,
        maxWidth: this.viewport.w,
        maxHeight: this.viewport.h,
        everyNthFrame: 1,
      });
    } catch {
      tab.casting = false;
      return;
    }
    // 靜態頁面可能不會主動送出畫面,保險起見補拍一張
    setTimeout(async () => {
      if (!tab.casting || tab.closed || tab.frameAt >= started) return;
      try {
        const r = await tab.cdp.send("Page.captureScreenshot", {
          format: "jpeg",
          quality: QUALITY,
        });
        this.acceptFrame(tab, Buffer.from(r.data, "base64"));
      } catch {
        // ignore
      }
    }, 400);
  }

  private async stopCast(tab: Tab) {
    if (!tab.casting) return;
    tab.casting = false;
    await tab.cdp.send("Page.stopScreencast").catch(() => undefined);
  }

  private acceptFrame(tab: Tab, buf: Buffer) {
    const packed = pack(MSG_FRAME, buf);
    tab.lastFrame = packed;
    tab.frameAt = Date.now();
    if (tab.id === this.activeId) this.broadcastFrame(packed);
  }

  private onScreencastFrame(
    tab: Tab,
    e: Protocol.Page.ScreencastFrameEvent,
  ) {
    // 永遠立刻 ack:Chromium 會在收到 ack 後才產生下一張畫面,
    // 任何延遲都會直接變成整個畫面的卡頓。
    const now = Date.now();
    if (now - tab.frameAt >= 1000 / FPS) {
      // 送出速率仍以 FPS 為上限,避免頻寬與編碼被推到極限
      this.acceptFrame(tab, Buffer.from(e.data, "base64"));
    }
    if (tab.closed) return;
    tab.cdp
      .send("Page.screencastFrameAck", { sessionId: e.sessionId })
      .catch(() => undefined);
  }

  // ───────────────────────── 導覽 ─────────────────────────

  private async refreshNav(tab: Tab) {
    if (tab.closed || this.closed) return;
    try {
      const h = await tab.cdp.send("Page.getNavigationHistory");
      const cur = h.entries[h.currentIndex];
      if (!cur) return;
      let url = cur.url;
      if (url.startsWith("chrome-error:")) url = cur.userTypedURL || url;
      const changed = url !== tab.url;
      tab.canGoBack = h.currentIndex > 0;
      tab.canGoForward = h.currentIndex < h.entries.length - 1;

      if (changed) {
        const verdict = checkUrl(url);
        if (!verdict.ok && !url.startsWith("chrome-error:")) {
          this.toast(verdict.reason);
          tab.pendingUrl = null;
          await tab.page.goto("about:blank").catch(() => undefined);
          return;
        }
        tab.url = url;
        tab.pendingUrl = null;
        tab.title = cur.title || "";
        if (url !== "about:blank") tab.internal = null;
        // 使用者開啟的本機檔案不記進瀏覽紀錄
        if (/^https?:/i.test(url) && !fileLabel(url)) this.scheduleHistory(tab);
      } else if (cur.title && cur.title !== tab.title) {
        this.setTitle(tab, cur.title);
      }
      if (tab.url === "about:blank" && !tab.internal && !tab.loading) {
        tab.internal = "newtab";
      }
      this.changed();
    } catch {
      // 分頁可能已關閉
    }
  }

  private go(tab: Tab, url: string) {
    tab.internal = null;
    tab.fileLabel = fileLabel(url);
    tab.pendingUrl = url;
    tab.loading = true;
    this.changed(true);
    tab.page
      .goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 })
      .catch(() => undefined);
  }

  private async navigateInput(input: string, inNewTab = false) {
    const r = resolveInput(input);
    if (!r) return;
    if (r.kind === "blocked") {
      this.toast(r.reason);
      return;
    }
    if (r.kind === "internal") {
      await this.openInternal(r.page);
      return;
    }
    if (inNewTab || !this.active) {
      await this.createTab({ url: r.url, activate: true });
      return;
    }
    this.go(this.active, r.url);
  }

  private async openInternal(page: InternalPage) {
    const tab = this.active;
    if (tab && tab.url === "about:blank" && !tab.loading) {
      tab.internal = page;
      this.changed(true);
      return;
    }
    await this.createTab({ internal: page, activate: true });
  }

  private async historyStep(delta: number) {
    const tab = this.active;
    if (!tab) return;
    try {
      const h = await tab.cdp.send("Page.getNavigationHistory");
      const entry = h.entries[h.currentIndex + delta];
      if (entry) {
        await tab.cdp.send("Page.navigateToHistoryEntry", { entryId: entry.id });
      }
    } catch {
      // ignore
    }
  }

  // ───────────────────────── 歷史紀錄 ─────────────────────────

  private scheduleHistory(tab: Tab) {
    if (tab.histTimer) clearTimeout(tab.histTimer);
    tab.histId = null;
    const url = tab.url;
    tab.histTimer = setTimeout(() => {
      tab.histTimer = null;
      void this.recordHistory(tab, url);
    }, 1500);
  }

  private async recordHistory(tab: Tab, url: string) {
    if (tab.closed || tab.url !== url || !/^https?:/i.test(url)) return;
    try {
      const rows = await db
        .insert(historyTable)
        .values({
          clientId: this.cid,
          url: url.slice(0, 2000),
          title: (tab.title || "").slice(0, 500),
        })
        .returning({ id: historyTable.id });
      if (tab.url === url) {
        tab.histId = rows[0]?.id ?? null;
        tab.histTitleAt = Date.now();
      }
    } catch (err) {
      console.error("[browser] history insert failed", err);
    }
  }

  private setTitle(tab: Tab, title: string) {
    if (tab.title === title) return;
    tab.title = title;
    if (tab.histId && Date.now() - tab.histTitleAt > 2000) {
      tab.histTitleAt = Date.now();
      db.update(historyTable)
        .set({ title: title.slice(0, 500) })
        .where(eq(historyTable.id, tab.histId))
        .catch(() => undefined);
    }
  }

  // ───────────────────────── 頁面橋接 / 對話框 ─────────────────────────

  private onBridge(tab: Tab, raw: string) {
    let m: { t?: string; v?: unknown; on?: unknown };
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    switch (m.t) {
      case "cursor": {
        if (tab.id !== this.activeId) return;
        const v = typeof m.v === "string" ? m.v : "default";
        this.emit({ t: "cursor", cursor: CURSORS.has(v) ? v : "default" });
        break;
      }
      case "title":
        if (typeof m.v === "string" && tab.url !== "about:blank") {
          this.setTitle(tab, m.v);
          this.changed();
        }
        break;
      case "fs":
        if (tab.id === this.activeId) {
          this.pageFullscreen = !!m.on;
          this.emit({ t: "fullscreen", on: this.pageFullscreen });
        }
        break;
    }
  }

  private onDialog(tab: Tab, d: Dialog) {
    if (d.type() === "beforeunload") {
      d.accept().catch(() => undefined);
      return;
    }
    tab.dialog = d;
    if (tab.id !== this.activeId) {
      void this.activate(tab.id);
    } else {
      this.emit({
        t: "dialog",
        kind: d.type() as DialogKind,
        message: d.message(),
        defaultValue: d.defaultValue(),
        origin: hostOf(tab.url),
      });
    }
  }

  // ───────────────────────── 下載 ─────────────────────────

  private async loadDownloads() {
    try {
      const rows = await db
        .select()
        .from(downloadsTable)
        .where(eq(downloadsTable.clientId, this.cid))
        .orderBy(desc(downloadsTable.createdAt))
        .limit(200);
      for (const r of rows) {
        let state = r.state as DownloadInfo["state"];
        if (state === "inProgress") {
          state = "canceled";
          await db
            .update(downloadsTable)
            .set({ state })
            .where(eq(downloadsTable.id, r.id));
        }
        this.downloadMap.set(r.id, {
          id: r.id,
          filename: r.filename,
          url: r.url,
          totalBytes: r.totalBytes,
          receivedBytes: r.receivedBytes,
          state,
          createdAt: r.createdAt.getTime(),
        });
      }
    } catch (err) {
      console.error("[browser] load downloads failed", err);
    }
  }

  private downloadList(): DownloadInfo[] {
    return [...this.downloadMap.values()].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  }

  private emitDownloads(immediate = false) {
    const fire = () => {
      this.dlTimer = null;
      this.emit({ t: "downloads", downloads: this.downloadList() });
    };
    if (immediate) {
      if (this.dlTimer) clearTimeout(this.dlTimer);
      fire();
      return;
    }
    if (!this.dlTimer) this.dlTimer = setTimeout(fire, 300);
  }

  private onDownloadBegin(e: Protocol.Browser.DownloadWillBeginEvent) {
    const info: DownloadInfo = {
      id: e.guid,
      filename: sanitizeFilename(e.suggestedFilename || "download"),
      url: e.url,
      totalBytes: 0,
      receivedBytes: 0,
      state: "inProgress",
      createdAt: Date.now(),
    };
    this.downloadMap.set(info.id, info);
    db.insert(downloadsTable)
      .values({
        id: info.id,
        clientId: this.cid,
        filename: info.filename,
        url: info.url.slice(0, 2000),
        state: "inProgress",
      })
      .onConflictDoNothing()
      .catch(() => undefined);
    this.emitDownloads(true);
    this.toast(`開始下載:${info.filename}`);
  }

  private onDownloadProgress(e: Protocol.Browser.DownloadProgressEvent) {
    const d = this.downloadMap.get(e.guid);
    if (!d) return;
    d.totalBytes = e.totalBytes;
    d.receivedBytes = e.receivedBytes;
    d.state = e.state;
    if (e.state !== "inProgress") {
      db.update(downloadsTable)
        .set({
          state: e.state,
          totalBytes: Math.round(e.totalBytes),
          receivedBytes: Math.round(e.receivedBytes),
        })
        .where(eq(downloadsTable.id, e.guid))
        .catch(() => undefined);
      this.emitDownloads(true);
      if (e.state === "completed") this.toast(`下載完成:${d.filename}`);
    } else {
      this.emitDownloads();
    }
  }

  private async removeDownload(id: string) {
    const d = this.downloadMap.get(id);
    if (!d) return;
    if (d.state === "inProgress") {
      await this.bcdp
        ?.send("Browser.cancelDownload", { guid: id })
        .catch(() => undefined);
    }
    this.downloadMap.delete(id);
    try {
      fs.rmSync(path.join(downloadsDir(this.cid), id), { force: true });
    } catch {
      // ignore
    }
    await db
      .delete(downloadsTable)
      .where(eq(downloadsTable.id, id))
      .catch(() => undefined);
    this.emitDownloads(true);
  }

  // ───────────────────────── 指令處理 ─────────────────────────

  enqueue(cmds: unknown[]) {
    this.lastActive = Date.now();
    this.queue = this.queue.then(async () => {
      for (const c of cmds) {
        if (this.closed) return;
        if (!c || typeof c !== "object" || typeof (c as Cmd).t !== "string") continue;
        try {
          await withTimeout(this.exec(c as Cmd), 20_000);
        } catch (err) {
          console.error("[browser] command failed", (c as Cmd).t, err);
        }
      }
    });
  }

  private async exec(cmd: Cmd) {
    switch (cmd.t) {
      case "mouse":
        this.mouse(cmd);
        break;
      case "key":
        await this.key(cmd);
        break;
      case "text": {
        const tab = this.active;
        if (tab && !tab.internal && typeof cmd.text === "string") {
          tab.cdp
            .send("Input.insertText", { text: cmd.text.slice(0, 100_000) })
            .catch(() => undefined);
        }
        break;
      }
      case "nav":
        if (typeof cmd.input === "string") await this.navigateInput(cmd.input.slice(0, 4000));
        break;
      case "openFile": {
        // 使用者從自己電腦選的檔案,交給真正的 Chromium 開啟
        if (
          typeof cmd.url !== "string" ||
          !checkUrl(cmd.url).ok ||
          !fileLabel(cmd.url)
        ) {
          this.toast("這個檔案無法開啟");
          break;
        }
        const tab = this.active;
        if (tab && !tab.loading && (tab.internal || tab.url === "about:blank")) {
          this.go(tab, cmd.url);
        } else {
          await this.createTab({ url: cmd.url, activate: true });
        }
        break;
      }
      case "internal":
        if (INTERNAL_PAGES.includes(cmd.page)) await this.openInternal(cmd.page);
        break;
      case "newtab":
        if (this.tabs.length >= MAX_TABS) {
          this.toast("開啟的分頁太多了");
          break;
        }
        if (cmd.input) {
          const r = resolveInput(cmd.input);
          if (r?.kind === "url") {
            const prevActive = this.activeId;
            const t = await this.createTab({ url: r.url, activate: !cmd.background });
            if (cmd.background) this.activeId = prevActive || t.id;
          } else if (r?.kind === "blocked") {
            this.toast(r.reason);
          } else if (r?.kind === "internal") {
            await this.createTab({ internal: r.page, activate: true });
          }
        } else {
          await this.createTab({ internal: "newtab", activate: true });
        }
        break;
      case "close": {
        const tab = this.tabs.find((t) => t.id === cmd.id);
        if (tab) await this.removeTab(tab, true);
        break;
      }
      case "closeOthers": {
        const keep = this.tabs.find((t) => t.id === cmd.id);
        if (!keep) break;
        for (const t of [...this.tabs]) if (t !== keep) await this.removeTab(t, true);
        await this.activate(keep.id);
        break;
      }
      case "closeRight": {
        const i = this.tabs.findIndex((t) => t.id === cmd.id);
        if (i < 0) break;
        for (const t of this.tabs.slice(i + 1)) await this.removeTab(t, true);
        break;
      }
      case "duplicate": {
        const src = this.tabs.find((t) => t.id === cmd.id);
        if (!src || this.tabs.length >= MAX_TABS) break;
        if (src.internal) await this.createTab({ internal: src.internal, activate: true });
        else await this.createTab({ url: src.url, activate: true });
        break;
      }
      case "move": {
        const i = this.tabs.findIndex((t) => t.id === cmd.id);
        if (i < 0) break;
        const [t] = this.tabs.splice(i, 1);
        const to = Math.min(Math.max(0, Math.round(num(cmd.index))), this.tabs.length);
        this.tabs.splice(to, 0, t);
        this.changed(true);
        break;
      }
      case "activate":
        await this.activate(cmd.id);
        break;
      case "back":
        await this.historyStep(-1);
        break;
      case "forward":
        await this.historyStep(1);
        break;
      case "reload": {
        const tab = this.active;
        if (!tab || tab.internal || tab.url === "about:blank") break;
        tab.loading = true;
        this.changed();
        await tab.cdp
          .send("Page.reload", { ignoreCache: !!cmd.hard })
          .catch(() => undefined);
        break;
      }
      case "stop": {
        const tab = this.active;
        if (!tab) break;
        await tab.cdp.send("Page.stopLoading").catch(() => undefined);
        tab.loading = false;
        tab.pendingUrl = null;
        this.changed();
        break;
      }
      case "resize": {
        const w = Math.min(3840, Math.max(200, Math.round(num(cmd.w, 1280))));
        const h = Math.min(2400, Math.max(120, Math.round(num(cmd.h, 720))));
        if (w === this.viewport.w && h === this.viewport.h) {
          await this.ensureCasting();
          break;
        }
        this.viewport = { w, h };
        const tab = this.active;
        if (!tab) break;
        const changed = await this.applyViewport(tab);
        if (changed && tab.casting) {
          await this.stopCast(tab);
        }
        await this.ensureCasting();
        break;
      }
      case "dialog": {
        const tab = this.active;
        const d = tab?.dialog;
        if (!tab || !d) break;
        tab.dialog = null;
        this.emit({ t: "dialogClosed" });
        if (cmd.accept) await d.accept(typeof cmd.text === "string" ? cmd.text : undefined).catch(() => undefined);
        else await d.dismiss().catch(() => undefined);
        break;
      }
      case "exitFullscreen": {
        const tab = this.active;
        if (!tab) break;
        this.pageFullscreen = false;
        this.emit({ t: "fullscreen", on: false });
        tab.page
          .evaluate("document.fullscreenElement ? document.exitFullscreen() : null")
          .catch(() => undefined);
        break;
      }
      case "dlCancel":
        await this.bcdp
          ?.send("Browser.cancelDownload", { guid: String(cmd.id) })
          .catch(() => undefined);
        break;
      case "dlRemove":
        await this.removeDownload(String(cmd.id));
        break;
      case "dlClear":
        for (const d of [...this.downloadMap.values()]) {
          if (d.state !== "inProgress") await this.removeDownload(d.id);
        }
        break;
      case "clearData": {
        const tab = this.active;
        if (!tab) break;
        await tab.cdp.send("Network.clearBrowserCookies").catch(() => undefined);
        await tab.cdp.send("Network.clearBrowserCache").catch(() => undefined);
        for (const t of this.tabs) {
          let origin = "";
          try {
            origin = new URL(t.url).origin;
          } catch {
            continue;
          }
          if (!origin.startsWith("http")) continue;
          await t.cdp
            .send("Storage.clearDataForOrigin", { origin, storageTypes: "all" })
            .catch(() => undefined);
        }
        this.toast("已清除 Cookie、快取與網站資料");
        break;
      }
    }
  }

  // ───────────────────────── 滑鼠 / 鍵盤 ─────────────────────────

  private mouse(c: MouseCmd) {
    const tab = this.active;
    if (!tab || tab.internal || tab.dialog) return;
    const x = num(c.x);
    const y = num(c.y);
    const modifiers = num(c.m) & 15;
    const buttons = num(c.bs) & 31;
    const btn = (b: number) => (b === 1 ? "middle" : b === 2 ? "right" : "left");
    const held =
      buttons & 1 ? "left" : buttons & 4 ? "middle" : buttons & 2 ? "right" : "none";
    let params: Protocol.Input.DispatchMouseEventRequest;
    switch (c.k) {
      case "move":
        params = { type: "mouseMoved", x, y, button: held, buttons, modifiers };
        break;
      case "down":
        params = {
          type: "mousePressed",
          x,
          y,
          button: btn(num(c.b)),
          buttons,
          clickCount: Math.max(1, Math.min(3, num(c.cc, 1))),
          modifiers,
        };
        break;
      case "up":
        params = {
          type: "mouseReleased",
          x,
          y,
          button: btn(num(c.b)),
          buttons,
          clickCount: Math.max(1, Math.min(3, num(c.cc, 1))),
          modifiers,
        };
        break;
      case "wheel":
        params = {
          type: "mouseWheel",
          x,
          y,
          deltaX: num(c.dx),
          deltaY: num(c.dy),
          modifiers,
        };
        break;
      default:
        return;
    }
    tab.cdp.send("Input.dispatchMouseEvent", params).catch(() => undefined);
  }

  private async key(c: KeyCmd) {
    const tab = this.active;
    if (!tab || tab.internal || tab.dialog) return;
    if (typeof c.key !== "string" || c.key.length > 32) return;
    const m = num(c.m) & 15;
    const kc = Math.round(num(c.kc));
    const code = typeof c.code === "string" ? c.code.slice(0, 32) : "";

    if (c.k === "up") {
      tab.cdp
        .send("Input.dispatchKeyEvent", {
          type: "keyUp",
          modifiers: m,
          key: c.key,
          code,
          windowsVirtualKeyCode: kc,
          nativeVirtualKeyCode: kc,
        })
        .catch(() => undefined);
      return;
    }

    const lower = c.key.toLowerCase();
    const ctrlLike = (m & 2) !== 0 || (m & 4) !== 0;
    let commands: string[] | undefined;
    if (ctrlLike && !(m & 1)) {
      if (lower === "a") commands = ["selectAll"];
      else if (lower === "c") commands = ["copy"];
      else if (lower === "x") commands = ["cut"];
      else if (lower === "z") commands = m & 8 ? ["redo"] : ["undo"];
      else if (lower === "y") commands = ["redo"];
    }
    if (commands && (lower === "c" || lower === "x")) {
      try {
        const r = await tab.cdp.send("Runtime.evaluate", {
          expression: SELECTION_SOURCE,
          returnByValue: true,
        });
        const text = r.result.value;
        if (typeof text === "string" && text) {
          this.emit({ t: "clipboard", text: text.slice(0, 1_000_000) });
        }
      } catch {
        // ignore
      }
    }

    const blocksText = (m & 4) !== 0 || ((m & 2) !== 0 && !(m & 1));
    let text: string | undefined;
    if (!blocksText) {
      if (c.key.length === 1) text = c.key;
      else if (c.key === "Enter") text = "\r";
      else if (c.key === "Tab") text = "\t";
    }
    tab.cdp
      .send("Input.dispatchKeyEvent", {
        type: text ? "keyDown" : "rawKeyDown",
        modifiers: m,
        key: c.key,
        code,
        windowsVirtualKeyCode: kc,
        nativeVirtualKeyCode: kc,
        autoRepeat: !!c.rep,
        text,
        unmodifiedText: text,
        commands,
      })
      .catch(() => undefined);
  }
}

// ───────────────────────── 全域管理 ─────────────────────────

const g = globalThis as unknown as {
  __cbSessions?: Map<string, BrowserSession>;
  __cbStarting?: Map<string, Promise<BrowserSession>>;
};
const sessions = (g.__cbSessions ??= new Map());
const starting = (g.__cbStarting ??= new Map());

export function peekSession(cid: string): BrowserSession | undefined {
  const s = sessions.get(cid);
  return s && !s.closed ? s : undefined;
}

export async function getSession(
  cid: string,
  w: number,
  h: number,
): Promise<BrowserSession> {
  const existing = peekSession(cid);
  if (existing) return existing;
  const pending = starting.get(cid);
  if (pending) return pending;

  if (sessions.size + starting.size >= MAX_SESSIONS) {
    const idle = [...sessions.values()]
      .filter((s) => s.subscriberCount === 0)
      .sort((a, b) => a.lastActive - b.lastActive)[0];
    if (!idle) {
      throw new Error("目前使用人數過多,請稍後再試");
    }
    await idle.dispose();
  }

  const session = new BrowserSession(cid);
  session.onDispose = () => {
    if (sessions.get(cid) === session) sessions.delete(cid);
  };
  const p = session
    .start(w, h)
    .then(() => {
      sessions.set(cid, session);
      return session;
    })
    .catch(async (err) => {
      await session.dispose().catch(() => undefined);
      throw err;
    })
    .finally(() => {
      starting.delete(cid);
    });
  starting.set(cid, p);
  return p;
}
