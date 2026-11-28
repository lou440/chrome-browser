import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Chrome",
  description:
    "網頁版 Chrome:由真正的 Chromium 引擎驅動,支援多分頁、書籤、瀏覽紀錄、下載與全螢幕。",
};

export const viewport: Viewport = {
  themeColor: "#202124",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body className="bg-[#202124] text-[#e8eaed] antialiased">{children}</body>
    </html>
  );
}
