import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { signalCommands } from '@/lib/mail/relay'

// POST /api/mail/messages/:id/body
// Old mail is backfilled as headers only, and older mail as text only (to keep
// the database small). Opening one queues a fetch of its text, HTML and
// attachment list, which mail-sync answers within a few seconds. Owner only.
//   ready       nothing to fetch
//   queued      no body yet: wait for it
//   upgrading   text is here; the HTML version is on its way
//   unavailable nothing more can be fetched (support@ mail)

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const message = await db.mailMessage.findFirst({
    where: { id: p.id, account: { userId } },
    select: { id: true, hasBody: true, richAt: true, bodyHtml: true, imapUid: true },
  })
  if (!message) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (message.hasBody && message.richAt) {
    if (message.bodyHtml !== null || message.imapUid === null) return NextResponse.json({ status: 'ready' })
    // No HTML: either the message has none, or the last fetch failed (then try again).
    const last = await db.mailCommand.findFirst({
      where: { messageId: message.id, kind: 'fetch_body' },
      orderBy: { createdAt: 'desc' },
      select: { status: true },
    })
    if (last?.status !== 'failed') return NextResponse.json({ status: 'ready' })
  }
  if (message.imapUid === null) return NextResponse.json({ status: message.hasBody ? 'ready' : 'unavailable' })

  const pending = await db.mailCommand.findFirst({
    where: { messageId: message.id, kind: 'fetch_body', status: 'pending' },
    select: { id: true },
  })
  if (!pending) await db.mailCommand.create({ data: { kind: 'fetch_body', messageId: message.id } })
  await signalCommands()
  return NextResponse.json({ status: message.hasBody ? 'upgrading' : 'queued' })
}
