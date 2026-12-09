// One-off: Kero-Bridge was removed on 2026-12-07 (its repo is gone too), so every row it left in AgentAction
// (action bridge / runner / bridge_msg / bridge_cmd) is deleted. scripts/vercel-build.sh runs this on production
// deploys; once the rows are gone it deletes nothing. After it has run, this file, its line in vercel-build.sh and
// RETIRED_ACTIONS in lib/live/data.ts can all go.
import pg from 'pg'

const url = process.env.DATABASE_URL
if (!url) {
  console.log('clear-bridge-snapshot: no DATABASE_URL, skipped')
  process.exit(0)
}

const client = new pg.Client({ connectionString: url })
try {
  await client.connect()
  const r = await client.query(`DELETE FROM "AgentAction" WHERE action IN ('bridge', 'runner', 'bridge_msg', 'bridge_cmd')`)
  console.log(`clear-bridge-snapshot: deleted ${r.rowCount} Kero-Bridge row(s)`)
} catch (e) {
  // never block a deploy over leftover data: the office no longer reads this row
  console.warn(`clear-bridge-snapshot: not cleared (${e instanceof Error ? e.message : e})`)
} finally {
  await client.end().catch(() => {})
}
