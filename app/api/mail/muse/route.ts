import { NextRequest, NextResponse } from 'next/server'
import { verifySignature } from '@/lib/mail/signature'
import { isReplay } from '@/lib/mail/replay'
import { ownerId } from '@/lib/mail/owner'
import { liziCatchUp, mailAi, museEnabled, runMuse } from '@/lib/mail/muse'
import { tick } from '@/lib/brief'

// POST /api/mail/muse — mail-sync calls this after new inbox mail arrives (and
// every 15 minutes), repeating while `remaining` > 0. Each call labels up to 20
// messages. Public route in middleware.ts: the HMAC signature is the only way in.

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > 10_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  if (!verifySignature(req.headers, raw)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })

  const userId = ownerId()
  if (!userId) return NextResponse.json({ error: 'ALLOWED_USER_ID not set' }, { status: 500 })
  // This knock (every 15 minutes) is also the office's clock: deadline pushes and
  // the morning brief (lib/brief.ts). The brief only runs when labelling left time.
  const started = Date.now()
  if (!museEnabled()) {
    await tick(userId)
    return NextResponse.json({ enabled: false, processed: 0, remaining: 0 })
  }

  try {
    // Workers AI answers more slowly: one batch per call keeps it inside 60 s.
    const out = await runMuse(userId, mailAi() === 'workers' ? 1 : 2)
    // Older 账单 mail from before 栗子 took bills over: a few at a time, only when this knock has nothing new.
    if (out.remaining === 0 && Date.now() - started < 15_000) await liziCatchUp(userId).catch((err) => console.error('[muse] 栗子 catch-up failed', err))
    await tick(userId, { brief: Date.now() - started < 12_000 })
    return NextResponse.json({ enabled: true, ...out })
  } catch (err) {
    console.error('[muse] run failed', err)
    return NextResponse.json({ error: 'Muse failed' }, { status: 502 })
  }
}
