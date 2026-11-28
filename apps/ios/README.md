# iOS / iPadOS app

This shell uses Capacitor's iOS runtime (WKWebView) to connect to the same HTTPS cloud browser service as the desktop clients.

## Generate the native Xcode project

Run on macOS with Xcode installed:

```bash
cd apps/ios
npm install
CHROME_BROWSER_CLOUD_URL=https://your-cloud-domain.example npx cap add ios
CHROME_BROWSER_CLOUD_URL=https://your-cloud-domain.example npx cap sync ios
npx cap open ios
```

Select an Apple Development / Distribution team in Xcode, configure the bundle identifier and signing, then archive the app. Export an IPA using an appropriate provisioning profile.

An IPA cannot be produced or installed as a normal app without Apple's signing and provisioning requirements. The cloud service must use HTTPS. Test touch input, keyboard behavior, file uploads, downloads, camera permissions and session persistence on physical devices before release.
