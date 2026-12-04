import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { verifySignature } from '@/lib/mail/signature'
import { isReplay } from '@/lib/mail/replay'
import { parseAttachments } from '@/lib/mail/attachments'

// Attachment bytes, in pieces of ~2.5 MB (Vercel takes ~4.5 MB per request):
//   mail-sync:    answering a fetch_attachment command (Gmail / Yahoo, on demand)
//   mail-inbound: right after a support@ message was ingested (no other copy exists)
// Public route in middleware.ts: the HMAC signature is the only way in.

export const runtime = 'nodejs'

const MAX_PIECES = 10 // 25 MB

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > 4_400_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  const source = verifySignature(req.headers, raw)
  if (!source) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })

  let b: any
  try {
    b = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const part = typeof b?.part === 'string' && /^[0-9A-Za-z.]{1,40}$/.test(b.part) ? b.part : null
  const seq = Number(b?.seq)
  const total = Number(b?.total)
  if (!part || !Number.isInteger(seq) || !Number.isInteger(total) || total < 1 || total > MAX_PIECES || seq < 0 || seq >= total) {
    return NextResponse.json({ error: 'Bad piece' }, { status: 400 })
  }
  if (typeof b.data !== 'string') return NextResponse.json({ error: 'No data' }, { status: 400 })

  let messageId: string | null = null
  if (source === 'mail-sync') {
    const cmd =
      typeof b.command === 'string'
        ? await db.mailCommand.findUnique({ where: { id: b.command }, select: { kind: true, arg: true, messageId: true } })
        : null
    if (!cmd || cmd.kind !== 'fetch_attachment' || cmd.arg !== part) {
      return NextResponse.json({ error: 'No such request' }, { status: 404 })
    }
    messageId = cmd.messageId
  } else {
    const address = typeof b.address === 'string' ? b.address.toLowerCase() : ''
    const m =
      typeof b.messageId === 'string'
        ? await db.mailMessage.findFirst({
            where: { messageId: b.messageId, account: { address, kind: 'cloudflare' } },
            select: { id: true },
          })
        : null
    if (!m) return NextResponse.json({ error: 'No such message' }, { status: 404 })
    messageId = m.id
  }

  const msg = await db.mailMessage.findUnique({ where: { id: messageId }, select: { attachments: true } })
  const info = parseAttachments(msg?.attachments)?.find((a) => a.part === part)
  if (!info) return NextResponse.json({ error: 'Unknown attachment' }, { status: 404 })

  const data = Buffer.from(b.data, 'base64')
  const fields = {
    total,
    filename: info.filename,
    mime: typeof b.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(b.mime) ? b.mime.toLowerCase() : info.mime,
    data,
  }
  await db.mailAttachment.upsert({
    where: { messageId_part_seq: { messageId, part, seq } },
    create: { messageId, part, seq, ...fields },
    update: fields,
  })
  return NextResponse.json({ ok: true })
}
