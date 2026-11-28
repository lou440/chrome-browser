import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer, { type Browser } from "puppeteer-core";

export const DATA_DIR =
  process.env.BROWSER_DATA_DIR ||
  path.join(/* turbopackIgnore: true */ process.cwd(), ".data");

export function profileDir(cid: string): string {
  return path.join(DATA_DIR, "profiles", cid);
}

export function downloadsDir(cid: string): string {
  return path.join(profileDir(cid), "downloads");
}

interface Runtime {
  executablePath: string;
  env: NodeJS.ProcessEnv;
  major: number;
  fullVersion: string;
  headless: "shell" | boolean;
}

const g = globalThis as unknown as {
  __cbRuntime?: Promise<Runtime>;
  __cbBrowsers?: Set<Browser>;
  __cbExitHook?: boolean;
};

const CJK = "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/SubsetOTF";
const FONT_FILES = [
  { name: "NotoSansTC-Regular.otf", url: `${CJK}/TC/NotoSansTC-Regular.otf` },
  { name: "NotoSansTC-Bold.otf", url: `${CJK}/TC/NotoSansTC-Bold.otf` },
  { name: "NotoSansSC-Regular.otf", url: `${CJK}/SC/NotoSansSC-Regular.otf` },
  { name: "NotoSansJP-Regular.otf", url: `${CJK}/JP/NotoSansJP-Regular.otf` },
  { name: "NotoSansKR-Regular.otf", url: `${CJK}/KR/NotoSansKR-Regular.otf` },
  {
    name: "NotoColorEmoji.ttf",
    url: "https://cdn.jsdelivr.net/npm/@expo-google-fonts/noto-color-emoji/400Regular/NotoColorEmoji_400Regular.ttf",
  },
];

/**
 * 內建的 Chromium 沒有中日韓字型與表情符號字型,第一次啟動時下載 Noto 字型,
 * 否則中文網站會顯示方塊。下載後存在資料目錄,之後直接複用。
 */
async function ensureCjkFonts(targetDir: string) {
  fs.mkdirSync(targetDir, { recursive: true });
  const localDir = path.join(DATA_DIR, "fonts");
  fs.mkdirSync(localDir, { recursive: true });
  await Promise.all(
    FONT_FILES.map(async (f) => {
      const local = path.join(/* turbopackIgnore: true */ localDir, f.name);
      const target = path.join(/* turbopackIgnore: true */ targetDir, f.name);
      try {
        if (!fs.existsSync(local) || fs.statSync(local).size < 100_000) {
          const res = await fetch(f.url, {
            signal: AbortSignal.timeout(120_000),
            redirect: "follow",
          });
          if (!res.ok) return;
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 100_000) return;
          fs.writeFileSync(local, buf);
        }
        if (!fs.existsSync(target)) fs.copyFileSync(local, target);
      } catch {
        // 字型下載失敗不影響瀏覽器啟動
      }
    }),
  );
}

/** 上次伺服器被強制終止時可能留下仍在使用同一設定檔的 Chromium,先清掉避免互相干擾 */
function killStaleChromium(dir: string): Promise<void> {
  return new Promise((resolve) => {
    execFile(
      "pkill",
      ["-9", "-f", `--user-data-dir=${dir}`],
      { timeout: 5000 },
      () => resolve(),
    );
  });
}

function getVersion(exe: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve) => {
    execFile(exe, ["--version"], { env, timeout: 15_000 }, (err, stdout) => {
      if (err) return resolve("");
      resolve(String(stdout).trim());
    });
  });
}

async function prepare(): Promise<Runtime> {
  const custom = process.env.CHROMIUM_PATH;
  if (custom) {
    const env = { ...process.env };
    const v = await getVersion(custom, env);
    const m = /(\d+)\.(\d+\.\d+\.\d+)/.exec(v);
    return {
      executablePath: custom,
      env,
      major: m ? Number(m[1]) : 130,
      fullVersion: m ? `${m[1]}.${m[2]}` : "130.0.0.0",
      headless: process.env.CHROMIUM_HEADLESS_SHELL === "1" ? "shell" : true,
    };
  }

  const mod = await import("@sparticuz/chromium");
  const chromium = mod.default;
  const executablePath = await chromium.executablePath();

  // Debian/Ubuntu 等一般 Linux 沒有 Chromium 需要的共用函式庫 (libnss3 等),
  // 套件內附的函式庫包預設只有在 AWS Lambda 才會解壓,這裡手動處理。
  const tmp = os.tmpdir();
  const libDir = path.join(tmp, "al2023", "lib");
  if (!fs.existsSync(libDir)) {
    const binDir = path.join(
      /* turbopackIgnore: true */ process.cwd(),
      "node_modules",
      "@sparticuz",
      "chromium",
      "bin",
    );
    await mod.inflate(path.join(binDir, "al2023.tar.br"));
  }
  const fontsDir = path.join(tmp, "fonts");
  await ensureCjkFonts(fontsDir);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    LD_LIBRARY_PATH: [libDir, process.env.LD_LIBRARY_PATH]
      .filter(Boolean)
      .join(":"),
    FONTCONFIG_PATH: fontsDir,
    HOME: process.env.HOME || tmp,
  };
  const v = await getVersion(executablePath, env);
  const m = /(\d+)\.(\d+\.\d+\.\d+)/.exec(v);
  return {
    executablePath,
    env,
    major: m ? Number(m[1]) : 130,
    fullVersion: m ? `${m[1]}.${m[2]}` : "130.0.0.0",
    headless: "shell",
  };
}

export function getRuntime(): Promise<Runtime> {
  if (!g.__cbRuntime) {
    g.__cbRuntime = prepare().catch((e) => {
      g.__cbRuntime = undefined;
      throw e;
    });
  }
  return g.__cbRuntime;
}

export function userAgentFor(major: number): string {
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

export const ACCEPT_LANGUAGE = "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7";

export function uaMetadata(major: number, fullVersion: string) {
  const brands = [
    { brand: "Chromium", version: String(major) },
    { brand: "Google Chrome", version: String(major) },
    { brand: "Not.A/Brand", version: "99" },
  ];
  return {
    brands,
    fullVersionList: [
      { brand: "Chromium", version: fullVersion },
      { brand: "Google Chrome", version: fullVersion },
      { brand: "Not.A/Brand", version: "99.0.0.0" },
    ],
    platform: "Windows",
    platformVersion: "10.0.0",
    architecture: "x86",
    model: "",
    mobile: false,
    bitness: "64",
    wow64: false,
  };
}

export interface Launched {
  browser: Browser;
  major: number;
  fullVersion: string;
  userAgent: string;
}

function installExitHook() {
  if (g.__cbExitHook) return;
  g.__cbExitHook = true;
  process.on("exit", () => {
    for (const b of g.__cbBrowsers ?? []) {
      try {
        b.process()?.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
  });
}

export async function launchBrowser(dir: string): Promise<Launched> {
  const rt = await getRuntime();
  fs.mkdirSync(dir, { recursive: true });
  await killStaleChromium(dir);
  // 搬到新主機後舊的鎖檔會讓 Chromium 拒絕啟動,同一個設定檔我們自己保證只會開一個行程
  for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
    try {
      fs.rmSync(path.join(/* turbopackIgnore: true */ dir, f), { force: true });
    } catch {
      // ignore
    }
  }

  const userAgent = userAgentFor(rt.major);
  const args = [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-infobars",
    "--disable-blink-features=AutomationControlled",
    "--disable-features=site-per-process,IsolateOrigins,Translate,MediaRouter,OptimizationHints,AudioServiceOutOfProcess",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--in-process-gpu",
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",
    "--lang=zh-TW",
    `--accept-lang=${ACCEPT_LANGUAGE}`,
    `--user-agent=${userAgent}`,
    "--password-store=basic",
    "--use-mock-keychain",
    "--force-color-profile=srgb",
    "--font-render-hinting=none",
    "--window-size=1280,800",
  ];

  const browser = await puppeteer.launch({
    executablePath: rt.executablePath,
    headless: rt.headless,
    userDataDir: dir,
    defaultViewport: null,
    args,
    env: rt.env as Record<string, string | undefined>,
    ignoreDefaultArgs: ["--enable-automation"],
    protocolTimeout: 120_000,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });

  g.__cbBrowsers ??= new Set();
  g.__cbBrowsers.add(browser);
  browser.on("disconnected", () => g.__cbBrowsers?.delete(browser));
  installExitHook();

  return {
    browser,
    major: rt.major,
    fullVersion: rt.fullVersion,
    userAgent,
  };
}
