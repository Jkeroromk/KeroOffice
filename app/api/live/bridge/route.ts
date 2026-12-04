import { NextRequest, NextResponse } from 'next/server'
import { verifyDeckSignature } from '@/lib/mail/signature'
import { isReplay } from '@/lib/mail/replay'
import { requireOwner } from '@/lib/mail/owner'
import { cleanSnapshot, getSnapshot, pendingCommand, recentMessages, saveSnapshot } from '@/lib/live/bridge'
import { getRunner } from '@/lib/live/runner'

// Kero-Bridge tasks in the office (lib/live/bridge.ts).
//   POST /api/live/bridge   the bridge snapshot, from tools/runner/office.py on Jason's PC. Public route in
//                           middleware.ts: the HMAC signature (KERO_DECK_SECRET, x-hive-source: kero-deck) is the way in.
//   GET  /api/live/bridge   what the 任务 panel shows: snapshot + runner + Jason's recent replies. Owner only.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > 400_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  if (!verifyDeckSignature(req.headers, raw)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const snap = cleanSnapshot(body)
  if (!snap) return NextResponse.json({ error: 'Not a bridge snapshot' }, { status: 400 })
  const { pushed } = await saveSnapshot(snap)
  return NextResponse.json({ ok: true, tasks: snap.tasks.length, pushed })
}

export async function GET() {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const [snapshot, runner, messages, command] = await Promise.all([getSnapshot(), getRunner(), recentMessages(), pendingCommand()])
  return NextResponse.json({ snapshot, runner, messages, command })
}
