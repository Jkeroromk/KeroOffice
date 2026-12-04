import { NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { relayStatus } from '@/lib/mail/relay'

// GET /api/mail/status — mail-sync's last heartbeat (kept in the relay, not in
// the database) for the Ops page. Owner only.

export async function GET() {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    return NextResponse.json((await relayStatus()) ?? { heartbeat: null, alerting: false, configured: false })
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 502 })
  }
}
