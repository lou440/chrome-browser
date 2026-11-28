const { app, BrowserWindow, shell, session } = require("electron");
const path = require("node:path");

let packagedCloudUrl;\ntry { packagedCloudUrl = require("./cloud-config.json").cloudUrl; } catch {}\nconst cloudUrl = process.env.CHROME_BROWSER_CLOUD_URL || packagedCloudUrl;

if (!cloudUrl || !/^https:\/\//i.test(cloudUrl)) {
  app.whenReady().then(() => {
    const win = new BrowserWindow({ width: 900, height: 640, autoHideMenuBar: true });
    win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
      "<h2>Chrome Browser PRO</h2><p>請設定 CHROME_BROWSER_CLOUD_URL 為有效的 HTTPS 雲端網址，再重新啟動。</p>"
    ));
  });
} else {
  app.whenReady().then(async () => {
    const ses = session.defaultSession;
    ses.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(["notifications", "clipboard-read", "clipboard-sanitized-write"].includes(permission));
    });

    const win = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 900,
      minHeight: 620,
      autoHideMenuBar: true,
      backgroundColor: "#0b1220",
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://")) shell.openExternal(url);
      return { action: "deny" };
    });

    win.webContents.on("will-navigate", (event, url) => {
      if (!url.startsWith(cloudUrl)) {
        event.preventDefault();
        if (url.startsWith("https://")) shell.openExternal(url);
      }
    });

    await win.loadURL(cloudUrl);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0 && cloudUrl) {
    const win = new BrowserWindow({ width: 1440, height: 900, autoHideMenuBar: true });
    win.loadURL(cloudUrl);
  }
});
