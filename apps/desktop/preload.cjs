const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("chromeBrowserPro", Object.freeze({
  platform: process.platform,
  appVersion: "1.0.0",
  isDesktopApp: true
}));
