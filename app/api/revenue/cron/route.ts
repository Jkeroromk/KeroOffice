import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { isReplay } from '@/lib/mail/replay'
import { signedHeader } from '@/lib/mail/signature'
import { syncAll } from '@/lib/revenue/sync'

// POST /api/revenue/cron — the hourly sync, sent by workers/mail-relay's cron.
// Public route in middleware.ts: an HMAC signature with REVENUE_CRON_SECRET (source
// "revenue-cron", over `${timestamp}.${body}`, 5 minutes) is the only way in, and all it
// can do is start a read-only sync. It returns nothing about the money.

export const runtime = 'nodejs'
export const maxDuration = 60

function verify(headers: Headers, raw: string): boolean {
  const secret = process.env.REVENUE_CRON_SECRET?.trim()
  if (!secret || secret.length < 32) return false
  if ((signedHeader(headers, 'source')) !== 'revenue-cron') return false
  const timestamp = signedHeader(headers, 'timestamp')
  const ts = Number(timestamp)
  if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false
  const expected = createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest()
  const given = Buffer.from(signedHeader(headers, 'signature'), 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > 1000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  if (!verify(req.headers, raw)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })
  const results = await syncAll()
  return NextResponse.json({ ok: results.every((r) => r.ok) })
}
