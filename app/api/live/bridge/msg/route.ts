import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { MSG_CHARS, addCommand, addMessage, recentMessages } from '@/lib/live/bridge'

// POST /api/live/bridge/msg — Jason, from the 任务 panel. Owner only.
//   { tid, text }        a reply to a running task (reaches its inbox) or a needs_jason task (answers it)
//   { cmd: "pause" }     stop picking up tasks / { cmd: "resume" } go on
// Stored as AgentAction rows; the PC picks them up within a minute (GET /api/live/bridge/inbox).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_PER_HOUR = 30

export async function POST(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  if (body?.cmd === 'pause' || body?.cmd === 'resume') return NextResponse.json({ command: await addCommand(body.cmd) })

  const tid = String(body?.tid ?? '')
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!/^\d{3,4}$/.test(tid)) return NextResponse.json({ error: 'Unknown task' }, { status: 400 })
  if (!text) return NextResponse.json({ error: '写点什么再发' }, { status: 400 })
  if (text.length > MSG_CHARS) return NextResponse.json({ error: `最多 ${MSG_CHARS} 字` }, { status: 400 })
  const recent = (await recentMessages(MAX_PER_HOUR + 1)).filter((m) => Date.now() - Date.parse(m.at) < 3600_000)
  if (recent.length >= MAX_PER_HOUR) return NextResponse.json({ error: '这一小时发得太多了，歇一会儿' }, { status: 429 })
  const out = await addMessage(tid, text)
  if ('error' in out) return NextResponse.json(out, { status: 409 })
  return NextResponse.json({ message: out })
}
