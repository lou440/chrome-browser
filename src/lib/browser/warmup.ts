/**
 * 伺服器啟動時預先解壓 Chromium + 字型，讓第一位使用者不用等。
 * 在 Next.js 的 instrumentation.ts 裡呼叫。
 */
export async function warmupChromium() {
  try {
    const { getRuntime } = await import("./chromium");
    const rt = await getRuntime();
    console.log(`[warmup] Chromium ready: ${rt ? "ok" : "fail"}`);
  } catch (e) {
    console.error("[warmup] Chromium warmup failed:", e);
  }
}
