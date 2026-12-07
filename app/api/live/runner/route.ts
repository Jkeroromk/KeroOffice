import { NextRequest, NextResponse } from 'next/server'
import { verifyDeckSignature } from '@/lib/mail/signature'
import { isReplay } from '@/lib/mail/replay'
import { cleanRunner, saveRunner } from '@/lib/live/runner'

// POST /api/live/runner — the Kero-Bridge runner's status.json, posted by
// tools/runner/office.py on Jason's PC each time it changes. Public route in
// middleware.ts: the HMAC signature (KERO_DECK_SECRET, x-kero-source: kero-deck)
// is the only way in.

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > 200_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  if (!verifyDeckSignature(req.headers, raw)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const status = cleanRunner(body)
  if (!status) return NextResponse.json({ error: 'Not a runner status' }, { status: 400 })
  await saveRunner(status)
  return NextResponse.json({ ok: true, state: status.state })
}
