import type { CapacitorConfig } from "@capacitor/cli";

const cloudUrl = process.env.CHROME_BROWSER_CLOUD_URL;

const config: CapacitorConfig = {
  appId: "com.chromebrowser.pro",
  appName: "Chrome Browser PRO",
  webDir: "www",
  server: cloudUrl
    ? { url: cloudUrl, cleartext: false, allowNavigation: [new URL(cloudUrl).hostname] }
    : undefined,
  ios: {
    contentInset: "automatic",
    scrollEnabled: true,
    allowsLinkPreview: true
  }
};

export default config;
