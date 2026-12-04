import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { museEnabled, museOne } from '@/lib/mail/muse'

// POST /api/mail/messages/:id/muse — label and summarise this one message now
// (for mail older than MUSE_DAYS, or to redo it). Owner only.

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!museEnabled()) return NextResponse.json({ error: 'Mail AI is not configured' }, { status: 503 })
  try {
    const ok = await museOne(userId, p.id)
    if (!ok) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[muse] one failed', err)
    return NextResponse.json({ error: 'Muse failed' }, { status: 502 })
  }
}
