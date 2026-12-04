import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { museEnabled } from '@/lib/mail/muse'
import { draftReply, replySubject } from '@/lib/mail/reply'

// POST /api/mail/messages/:id/reply  { ai?: boolean }
// Starts (or re-drafts) the reply to a message: with ai, the mail AI writes a
// first version; without, an empty draft. Nothing is sent here. Owner only.

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let ai = false
  try {
    ai = (await req.json())?.ai === true
  } catch {}

  const message = await db.mailMessage.findFirst({
    where: { id: p.id, account: { userId } },
    select: {
      id: true,
      subject: true,
      fromAddr: true,
      fromName: true,
      bodyText: true,
      snippet: true,
      folder: true,
      account: { select: { kind: true, address: true } },
    },
  })
  if (!message) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (message.folder === 'sent') return NextResponse.json({ error: 'Cannot reply to your own sent mail here' }, { status: 400 })

  let body = ''
  if (ai) {
    if (!museEnabled()) return NextResponse.json({ error: 'not-configured' }, { status: 501 })
    try {
      body = await draftReply(message)
    } catch (err) {
      console.error('[reply] draft failed', err)
      return NextResponse.json({ error: 'AI 这次没写成，等一下再试' }, { status: 502 })
    }
  }

  // One open draft per message: reuse it.
  const open = await db.mailDraft.findFirst({
    where: { messageId: message.id, status: { in: ['draft', 'failed'] } },
    orderBy: { createdAt: 'desc' },
  })
  const data = {
    body,
    subject: replySubject(message.subject || ''),
    toAddrs: [message.fromAddr],
    author: ai ? 'muse' : 'jason',
    status: 'draft',
    error: null,
  }
  const draft = open
    ? await db.mailDraft.update({ where: { id: open.id }, data })
    : await db.mailDraft.create({ data: { ...data, messageId: message.id } })
  return NextResponse.json(draft)
}
