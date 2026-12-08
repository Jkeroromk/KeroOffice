#!/bin/sh
# Vercel runs this instead of `npm run build`.
# Production deploys sync the Prisma schema to the database first, over the
# direct (non-pooled) connection. Preview deploys share the same database,
# so they never touch the schema.
# `db push` refuses changes that would lose data, which fails the deploy
# instead of dropping anything.
set -e

if [ "$VERCEL_ENV" = "production" ]; then
  DB_URL="${DATABASE_URL_UNPOOLED:-$DATABASE_URL}"
  echo "Syncing database schema…"
  DATABASE_URL="$DB_URL" npx prisma db push
  # one-off (2026-12-07): Kero-Bridge is gone, drop its last stored snapshot
  DATABASE_URL="$DB_URL" node scripts/clear-bridge-snapshot.mjs
fi

# The KeroDeck Stream Deck plugin, served at /downloads/KeroDeck.streamDeckPlugin
node scripts/pack-deck.mjs

npx next build
