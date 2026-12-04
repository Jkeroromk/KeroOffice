import { NextRequest, NextResponse } from 'next/server'
import { verifyDeckSignature } from '@/lib/mail/signature'
import { isReplay } from '@/lib/mail/replay'
import { ack } from '@/lib/live/bridge'

// POST /api/live/bridge/ack { ids } — the PC wrote these replies into its inbox / applied the pause switch.
// Signed with KERO_DECK_SECRET like the other runner routes.

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > 20_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  if (!verifyDeckSignature(req.headers, raw)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })
  let ids: unknown
  try {
    ids = JSON.parse(raw)?.ids
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  if (!Array.isArray(ids)) return NextResponse.json({ error: 'ids missing' }, { status: 400 })
  return NextResponse.json({ ok: true, acked: await ack(ids as string[]) })
}
