import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { verifyAgentSignature } from '@/lib/mail/signature'
import { isReplay } from '@/lib/mail/replay'
import { notifyOwner, pushConfigured } from '@/lib/push'

// POST /api/push/notify { agent, title, body, url?, tag? }
// For the Kero OS agents on the NAS (agent-runner): their way to reach Jason's
// phone. Public route in middleware.ts: the HMAC signature (AGENT_RUNNER_SECRET,
// x-kero-source: agent-runner) is the only way in.

export const runtime = 'nodejs'

const MAX_PER_HOUR = 20 // a looping agent must not bury the phone

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > 5_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  if (!verifyAgentSignature(req.headers, raw)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })
  if (!pushConfigured()) return NextResponse.json({ error: 'VAPID keys not set' }, { status: 503 })

  let body: any
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const agent = text(body?.agent, 40)
  const title = text(body?.title, 120)
  const msg = text(body?.body, 400)
  if (!agent || !/^[a-z0-9-]+$/.test(agent) || !title || !msg) {
    return NextResponse.json({ error: 'agent (a-z, 0-9, -), title and body are required' }, { status: 400 })
  }
  const url = text(body?.url, 300)
  const tag = text(body?.tag, 64)

  const recent = await db.agentAction.count({
    where: { action: 'push', agent: { notIn: ['muse', 'jason'] }, createdAt: { gte: new Date(Date.now() - 3600_000) } },
  })
  if (recent >= MAX_PER_HOUR) return NextResponse.json({ error: 'Too many pushes this hour' }, { status: 429 })

  const out = await notifyOwner({ title, body: msg, url: url?.startsWith('/') ? url : undefined, tag: tag ?? undefined }, agent)
  return NextResponse.json(out)
}
