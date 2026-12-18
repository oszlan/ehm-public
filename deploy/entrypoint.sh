#!/bin/sh
set -e
cd /app/apps/api
echo "[entrypoint] prisma migrate deploy"
./node_modules/.bin/prisma migrate deploy
if [ "${SEED_ON_BOOT:-false}" = "true" ]; then
  echo "[entrypoint] seed demo/base data"
  ./node_modules/.bin/tsx prisma/seed.ts || echo "[entrypoint] seed skipped/failed"
fi
exec node dist/main.js
