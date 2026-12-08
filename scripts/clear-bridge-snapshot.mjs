// One-off, 2026-12-07: Kero-Bridge was removed, so the last bridge snapshot it posted (the AgentAction row with
// action = "bridge", once lib/live/bridge.ts) is deleted from the database. scripts/vercel-build.sh runs this on
// production deploys; once the row is gone it deletes nothing. Safe to remove this file (and its line in
// vercel-build.sh) after it has run once.
import pg from 'pg'

const url = process.env.DATABASE_URL
if (!url) {
  console.log('clear-bridge-snapshot: no DATABASE_URL, skipped')
  process.exit(0)
}

const client = new pg.Client({ connectionString: url })
try {
  await client.connect()
  const r = await client.query(`DELETE FROM "AgentAction" WHERE action = 'bridge'`)
  console.log(`clear-bridge-snapshot: deleted ${r.rowCount} bridge snapshot row(s)`)
} catch (e) {
  // never block a deploy over leftover data: the office no longer reads this row
  console.warn(`clear-bridge-snapshot: not cleared (${e instanceof Error ? e.message : e})`)
} finally {
  await client.end().catch(() => {})
}
