#!/bin/bash
set -e

# 等 PostgreSQL 就緒
echo "[entrypoint] Waiting for database..."
MAX_RETRIES=30
RETRY=0
until node -e "
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL });
p.query('SELECT 1').then(() => { p.end(); process.exit(0); }).catch(() => process.exit(1));
" 2>/dev/null; do
  RETRY=$((RETRY+1))
  if [ $RETRY -ge $MAX_RETRIES ]; then
    echo "[entrypoint] Database not reachable, skipping migration"
    break
  fi
  echo "[entrypoint] Waiting for DB... ($RETRY/$MAX_RETRIES)"
  sleep 2
done

# 推送 schema (idempotent)
if [ $RETRY -lt $MAX_RETRIES ]; then
  echo "[entrypoint] Pushing database schema..."
  npx drizzle-kit push --config=drizzle.config.ts || echo "[entrypoint] drizzle-kit push skipped (non-fatal)"
fi

echo "[entrypoint] Starting Next.js server..."
exec node server.js
