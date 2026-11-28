# Cloud service deployment

The uploaded application archive contains a Next.js standalone Docker service, Puppeteer/Chromium, PostgreSQL/Drizzle, noVNC and QEMU support. Import that server source into this repository (or deploy it from its existing source repository) before building client installers.

## Required service configuration

- `DATABASE_URL`: PostgreSQL connection string
- `BROWSER_DATA_DIR=/app/.data`: persistent browser profiles and session data
- `SCREENCAST_FPS=30`
- `SCREENCAST_QUALITY=48`
- `MAX_BROWSER_SESSIONS=4`
- `BROWSER_IDLE_MINUTES=20`

Attach a persistent volume at `/app/.data`. Restrict access to authenticated users, use HTTPS, apply per-user session quotas, and never expose database credentials to clients.

## Client configuration

Set `CHROME_BROWSER_CLOUD_URL` to the public HTTPS URL of this service for Electron and Capacitor builds.

## Important source/repository note

The target GitHub repository was empty at bootstrap time (no README, package.json or application source could be fetched). The ZIP archive is present in the conversation workspace, but this initial GitHub scaffold does not yet contain its 204 source/archive entries. Import the original server source before attempting a cloud deployment.
