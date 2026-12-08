import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { signalCommands } from '@/lib/mail/relay'
import { PREVIEWABLE, parseAttachments } from '@/lib/mail/attachments'

// GET  /api/mail/messages/:id/attachments/:part           → the file (once fetched)
// GET  /api/mail/messages/:id/attachments/:part?status=1  → { status: ready | pending | failed | none }
// POST /api/mail/messages/:id/attachments/:part           → fetch it from Gmail / Yahoo (via mail-sync)
// Owner only. Attachments are never downloaded ahead of time: only when opened.

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; part: string }> }

async function load(userId: string, id: string, part: string) {
  const message = await db.mailMessage.findFirst({
    where: { id, account: { userId } },
    select: { id: true, imapUid: true, attachments: true },
  })
  const info = message ? parseAttachments(message.attachments)?.find((a) => a.part === part) : undefined
  if (!message || !info) return null
  const pieces = await db.mailAttachment.findMany({
    where: { messageId: id, part },
    orderBy: { seq: 'asc' },
    select: { seq: true, total: true, mime: true, filename: true },
  })
  const ready = pieces.length > 0 && pieces.length === pieces[0].total
  return { message, info, pieces, ready }
}

async function status(messageId: string, part: string, ready: boolean) {
  if (ready) return 'ready'
  const cmd = await db.mailCommand.findFirst({
    where: { messageId, kind: 'fetch_attachment', arg: part },
    orderBy: { createdAt: 'desc' },
    select: { status: true, error: true },
  })
  if (!cmd) return 'none'
  if (cmd.status === 'failed') return cmd.error === 'too large' ? 'too_large' : 'failed'
  // done but not all pieces here yet: still arriving
  return 'pending'
}

export async function GET(req: NextRequest, { params }: Params) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const part = decodeURIComponent(p.part)
  const a = await load(userId, p.id, part)
  if (!a) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  if (new URL(req.url).searchParams.has('status')) {
    return NextResponse.json({ status: await status(a.message.id, part, a.ready) })
  }
  if (!a.ready) return NextResponse.json({ error: 'Not fetched yet' }, { status: 404 })

  const rows = await db.mailAttachment.findMany({ where: { messageId: a.message.id, part }, orderBy: { seq: 'asc' }, select: { data: true } })
  const bytes = Buffer.concat(rows.map((r) => Buffer.from(r.data)))
  const mime = a.pieces[0].mime
  // Only plain images and PDFs open inline; anything else (HTML, SVG, ...) is a
  // download, so a hostile attachment can never run on Kero Office's own origin.
  const inline = PREVIEWABLE.has(mime)
  const name = encodeURIComponent(a.info.filename)
  return new NextResponse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer, {
    headers: {
      'content-type': inline ? mime : 'application/octet-stream',
      'content-length': String(bytes.length),
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=3600',
      ...(mime === 'application/pdf' ? {} : { 'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" }),
    },
  })
}

export async function POST(_req: NextRequest, { params }: Params) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const part = decodeURIComponent(p.part)
  const a = await load(userId, p.id, part)
  if (!a) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (a.ready) return NextResponse.json({ status: 'ready' })
  // support@ mail: the Worker sends attachments along; if they are not here, there is no other copy.
  if (a.message.imapUid === null) return NextResponse.json({ status: 'unavailable' })

  const pending = await db.mailCommand.findFirst({
    where: { messageId: a.message.id, kind: 'fetch_attachment', arg: part, status: 'pending' },
    select: { id: true },
  })
  if (!pending) await db.mailCommand.create({ data: { kind: 'fetch_attachment', arg: part, messageId: a.message.id } })
  await signalCommands()
  return NextResponse.json({ status: 'pending' })
}
