import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { verifySignature } from '@/lib/mail/signature'
import { isReplay } from '@/lib/mail/replay'
import { parseAttachments, parseHtml } from '@/lib/mail/attachments'
import { draftForSending, markDone } from '@/lib/mail/send'
import { signalCommands } from '@/lib/mail/relay'

// The NAS has no inbound port, so mail-sync polls here for Kero Office-side changes to
// write back to Gmail / Yahoo over IMAP (read, star, trash, archive) and for
// on-demand body fetches of old headers-only messages, then reports results.
// Public route in middleware.ts: mail-sync's HMAC signature is the only way in.

export const runtime = 'nodejs'

const MAX_TEXT_CHARS = 200_000
const BATCH = 50
const URGENT = ['send_mail', 'fetch_body']

export async function GET(req: NextRequest) {
  if (verifySignature(req.headers, '') !== 'mail-sync') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const select = {
    id: true,
    kind: true,
    arg: true,
    message: {
      select: {
        imapMailbox: true,
        imapUid: true,
        imapUidValidity: true,
        account: { select: { address: true } },
      },
    },
  } as const
  // Replies and body fetches go first: a big "全部已读" must not hold up a send.
  const urgent = await db.mailCommand.findMany({
    where: { status: 'pending', kind: { in: URGENT } },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
    select,
  })
  const rest =
    urgent.length < BATCH
      ? await db.mailCommand.findMany({
          where: { status: 'pending', kind: { notIn: URGENT } },
          orderBy: { createdAt: 'asc' },
          take: BATCH - urgent.length,
          select,
        })
      : []
  const commands = [...urgent, ...rest]

  const out = []
  for (const c of commands) {
    if (!c.message.imapMailbox || c.message.imapUid === null) continue
    // send_mail: the reply itself travels with the command.
    const draft = c.kind === 'send_mail' && c.arg ? await draftForSending(c.arg) : null
    if (c.kind === 'send_mail' && !draft) {
      await db.mailCommand.update({ where: { id: c.id }, data: { status: 'failed', error: 'draft not sendable', doneAt: new Date() } })
      continue
    }
    out.push({
      id: c.id,
      kind: c.kind,
      arg: c.arg,
      address: c.message.account.address,
      mailbox: c.message.imapMailbox,
      uid: c.message.imapUid,
      uidValidity: c.message.imapUidValidity,
      ...(draft ? { draft } : {}),
    })
  }
  return NextResponse.json({ commands: out })
}

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > 4_400_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  if (verifySignature(req.headers, raw) !== 'mail-sync') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })

  let body: { results?: unknown }
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const results = Array.isArray(body.results) ? body.results.slice(0, 50) : []
  const now = new Date()

  for (const r of results as Array<{ id?: unknown; ok?: unknown; error?: unknown; body?: any }>) {
    if (typeof r?.id !== 'string') continue
    const cmd = await db.mailCommand.findUnique({ where: { id: r.id }, select: { kind: true, messageId: true, arg: true } })
    if (!cmd) continue
    await db.mailCommand.update({
      where: { id: r.id },
      data: {
        status: r.ok === true ? 'done' : 'failed',
        error: typeof r.error === 'string' ? r.error.slice(0, 500) : null,
        doneAt: now,
      },
    })
    if (cmd.kind === 'send_mail' && cmd.arg) {
      await db.mailDraft.updateMany({
        where: { id: cmd.arg, status: 'sending' },
        data:
          r.ok === true
            ? { status: 'sent', sentAt: now, error: null }
            : { status: 'failed', error: typeof r.error === 'string' ? r.error.slice(0, 300) : 'send failed' },
      })
    }
    if (cmd.kind === 'send_mail' && r.ok === true) await markDone(cmd.messageId)
    if (cmd.kind === 'fetch_body') {
      // { body: { text, html, attachments } }; an older mail-sync sends { text } only.
      const rich = r.ok === true && r.body && typeof r.body === 'object'
      const b = rich ? r.body : r.ok === true && typeof (r as any).text === 'string' ? { text: (r as any).text } : null
      const text = typeof b?.text === 'string' ? b.text.slice(0, MAX_TEXT_CHARS) : null
      const attachments = parseAttachments(b?.attachments)
      await db.mailMessage.update({
        where: { id: cmd.messageId },
        data: b
          ? {
              ...(text !== null
                ? { bodyText: text, hasBody: true, snippet: text.replace(/\s+/g, ' ').trim().slice(0, 200) }
                : {}),
              ...(rich ? { bodyHtml: parseHtml(b.html), richAt: now } : {}),
              ...(attachments ? { attachments } : {}),
            }
          : // Could not fetch (often the connection was busy): it is asked again next time it is opened.
            {},
      })
    }
  }

  // mail-sync takes one batch per signal: when more is still queued (a big
  // "全部已读"), signal again so the rest follows in seconds, not at the 15-minute
  // check. Only counts commands mail-sync can actually be handed.
  if (results.length) {
    const left = await db.mailCommand.count({
      where: { status: 'pending', message: { imapUid: { not: null }, imapMailbox: { not: null } } },
    })
    if (left > 0) await signalCommands()
  }

  return NextResponse.json({ ok: true })
}
