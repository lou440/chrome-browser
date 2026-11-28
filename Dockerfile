# ── 建置階段 ──────────────────────────────────────────────
FROM node:22-bookworm-slim AS builder

WORKDIR /app

RUN apt-get update -qq && apt-get install -y --no-install-recommends \
    python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY . .

# standalone 模式建置
ENV NEXT_TELEMETRY_DISABLED=1
ARG DATABASE_URL=postgresql://skip:skip@skip:5432/skip
ENV DATABASE_URL=$DATABASE_URL
RUN npm run build

# ── 執行階段 ──────────────────────────────────────────────
FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Chromium 系統依賴 + 中日韓字型 + QEMU/VM 工具
RUN apt-get update -qq && apt-get install -y --no-install-recommends \
    libglib2.0-0 libnss3 libnspr4 libdbus-1-3 \
    libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
    libxcb1 libxkbcommon0 libx11-6 libxcomposite1 \
    libxdamage1 libxext6 libxfixes3 libxrandr2 \
    libgbm1 libpango-1.0-0 libcairo2 libasound2 libatspi2.0-0 \
    fonts-noto-cjk \
    qemu-system-x86 qemu-utils websockify novnc \
    curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# 建立非 root 使用者
RUN groupadd --gid 1001 nodejs && \
    useradd --uid 1001 --gid nodejs --shell /bin/bash --create-home nextjs

# 複製 standalone 建置產物
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# 複製 @sparticuz/chromium (含 bin/*.br 解壓用資料)
# standalone 的 node_modules 已包含大部分,但要確保 bin 在正確位置
COPY --from=builder --chown=nextjs:nodejs \
    /app/node_modules/@sparticuz/chromium/bin \
    ./node_modules/@sparticuz/chromium/bin

# 複製 schema 供 drizzle-kit push
COPY --from=builder --chown=nextjs:nodejs /app/src/db ./src/db
COPY --from=builder --chown=nextjs:nodejs /app/drizzle.config.ts ./
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.bin/drizzle-kit ./node_modules/.bin/drizzle-kit
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/drizzle-kit ./node_modules/drizzle-kit

# 資料目錄
RUN mkdir -p /app/.data/fonts /app/.data/iso /app/.data/profiles /app/.data/vm && \
    chown -R nextjs:nodejs /app/.data

COPY --chown=nextjs:nodejs docker-entrypoint.sh ./
RUN chmod +x /app/docker-entrypoint.sh

USER nextjs
EXPOSE 3000

ENTRYPOINT ["/app/docker-entrypoint.sh"]
