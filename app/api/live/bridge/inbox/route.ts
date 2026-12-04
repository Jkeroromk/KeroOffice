import { NextRequest, NextResponse } from 'next/server'
import { verifyDeckSignature } from '@/lib/mail/signature'
import { inbox } from '@/lib/live/bridge'

// GET /api/live/bridge/inbox — what Jason wrote to the runner in the office and has not reached the PC yet:
// replies { id, tid, text } and the newest pause / resume switch. Polled by tools/runner/office.py (watch.py every
// minute, the runner's tick). Signed like /api/live/deck (empty body). The PC acks with POST /api/live/bridge/ack.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  if (!verifyDeckSignature(req.headers, '')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { messages, command } = await inbox()
  return NextResponse.json({ messages: messages.map(({ id, tid, text, at }) => ({ id, tid, text, at })), command })
}
