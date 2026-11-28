/**
 * Next.js Instrumentation Hook
 * 在 server 啟動時執行一次，用來預熱 Chromium 引擎。
 * 這樣第一位使用者不需要等待 Chromium 解壓（原本需要 10-30 秒）。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { warmupChromium } = await import("./lib/browser/warmup");
    // 不 await，讓 server 繼續啟動，背景解壓
    void warmupChromium();
  }
}
