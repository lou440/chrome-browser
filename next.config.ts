import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",

  async rewrites() {
    return [
      { source: "/vmws", destination: "http://127.0.0.1:6080" },
      { source: "/vmws/:path*", destination: "http://127.0.0.1:6080/:path*" },
    ];
  },
  // 這些套件含有原生二進位檔,必須保留在 Node 端執行,不能被打包
  serverExternalPackages: ["puppeteer-core", "@sparticuz/chromium"],
  poweredByHeader: false,
};

export default nextConfig;
