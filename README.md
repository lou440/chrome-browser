# Chrome Browser PRO

Cloud-connected browser clients for Windows, macOS, iPhone and iPad.

## Architecture

- **Cloud service:** the existing Next.js + Chromium/Puppeteer + PostgreSQL application.
- **Windows/macOS:** Electron desktop shell. Browser rendering and sessions remain on the cloud service.
- **iOS/iPadOS:** Capacitor + WKWebView shell pointing to the same HTTPS cloud service.

> This repository was empty when the platform work began. The uploaded source archive must be imported into this repository before the cloud service can be deployed. The client scaffolding below is intentionally separate from that server source.

## Configure the cloud URL

Set `CHROME_BROWSER_CLOUD_URL` to the public HTTPS URL of the deployed Next.js service.

For local desktop development:

```bash
cd apps/desktop
npm install
CHROME_BROWSER_CLOUD_URL=https://your-cloud-domain.example npm run dev
```

On Windows PowerShell:

```powershell
$env:CHROME_BROWSER_CLOUD_URL="https://your-cloud-domain.example"
npm run dev
```

## Desktop builds

```bash
cd apps/desktop
npm install
npm run dist:win
npm run dist:mac
```

Windows installers are built on Windows runners; macOS DMG files are built on macOS runners. macOS distribution/notarization requires Apple signing credentials.

## iOS / iPadOS

See [apps/ios/README.md](apps/ios/README.md). An IPA requires Xcode and Apple code signing/provisioning. The GitHub Actions workflow can build the iOS app after signing secrets are configured.

## Cloud deployment

See [cloud/DEPLOYMENT.md](cloud/DEPLOYMENT.md). Keep Chromium, PostgreSQL, session data and credentials on the server. Do not embed database credentials or browser service secrets in desktop/mobile clients.
