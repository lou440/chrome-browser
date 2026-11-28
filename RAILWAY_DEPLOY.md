# Railway 部署指南

## 步驟一：安裝 Railway CLI（可選）

```bash
npm install -g @railway/cli
railway login
```

## 步驟二：建立 Railway 專案

1. 前往 https://railway.app
2. 點擊 **New Project**
3. 選擇 **Deploy from GitHub repo**（建議）或 **Empty Project**

## 步驟三：加入 PostgreSQL

1. 在 Railway 專案頁面點擊 **＋ New**
2. 選擇 **Database → PostgreSQL**
3. Railway 會自動產生 `DATABASE_URL` 環境變數

## 步驟四：加入 Web Service

1. 再點擊 **＋ New → GitHub Repo**
2. 選擇你 push 了這份程式碼的 repo
3. Railway 偵測到 `Dockerfile` 後會自動用 Docker 建置

## 步驟五：設定環境變數

在 Web Service 的 **Variables** 分頁加入：

| 變數名稱 | 值 | 說明 |
|---------|-----|------|
| `DATABASE_URL` | (Railway PostgreSQL 自動連結) | 資料庫連線 |
| `BROWSER_DATA_DIR` | `/app/.data` | 瀏覽器資料儲存位置 |
| `SCREENCAST_FPS` | `30` | 畫面幀率 |
| `SCREENCAST_QUALITY` | `48` | JPEG 品質 (20-95) |
| `MAX_BROWSER_SESSIONS` | `4` | 最大同時使用者數 |
| `BROWSER_IDLE_MINUTES` | `20` | 閒置幾分鐘後關閉瀏覽器 |

## 步驟六：掛載持久化磁碟（重要！）

Chromium 設定檔（包含 Cookie、登入狀態）需要持久化儲存：

1. 在 Web Service 設定頁面選 **Volumes**
2. 新增 Volume：
   - **Mount Path**: `/app/.data`
3. 這樣重新部署後書籤、登入狀態都會保留

## 步驟七：Deploy

點擊 **Deploy** 或推送 commit 到 GitHub，Railway 會自動建置並部署。

## 注意事項

- **記憶體需求**：Chromium 每個會話約佔 300-500MB，建議 Railway Plan 選 2GB+ 方案
- **CPU**：QEMU VM 功能需要較多 CPU，若不需要可在 `src/lib/vm.ts` 停用
- **Alpine ISO**：第一次啟動 VM 功能時會自動下載 64MB 的 Alpine ISO
- **中日韓字型**：Dockerfile 已安裝 `fonts-noto-cjk`，不需要額外下載

## 常見問題

### Chromium 無法啟動
確認 Dockerfile 中的系統依賴都有安裝。`@sparticuz/chromium` 在 Debian 上需要額外的共用函式庫。

### VM 功能（QEMU）不可用
Railway 的容器環境通常沒有 `/dev/kvm`，QEMU 會用 TCG 軟體模擬（較慢但可用）。

### 資料庫連線失敗
確認 `DATABASE_URL` 環境變數正確設定，且 PostgreSQL service 與 Web Service 在同一個 Railway Project。
