import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { signalCommands } from '@/lib/mail/relay'
import { DOMAIN_NAME, angle, markDone } from '@/lib/mail/send'

// POST /api/mail/drafts/:id  { action: 'send', body } | { action: 'discard' }
// Sending is only ever this explicit request from Jason (the reader asks him
// to confirm first). Owner only.
//   Gmail / Yahoo     → mail-sync on the NAS sends it over SMTP with the app
//                       password it already has (queued while the NAS sleeps)
//   support@ / social@ → Resend (RESEND_API_KEY), from that address

export const runtime = 'nodejs'

const RESEND_KEY = (process.env.RESEND_API_KEY ?? '').trim()

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let input: { action?: unknown; body?: unknown }
  try {
    input = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }

  const draft = await db.mailDraft.findFirst({
    where: { id: p.id, message: { account: { userId } } },
    include: {
      message: {
        select: { id: true, messageId: true, imapUid: true, account: { select: { kind: true, address: true } } },
      },
    },
  })
  if (!draft) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  if (input.action === 'discard') {
    if (draft.status === 'sent' || draft.status === 'sending') return NextResponse.json({ error: 'Already sent' }, { status: 409 })
    await db.mailDraft.update({ where: { id: draft.id }, data: { status: 'discarded' } })
    return NextResponse.json({ ok: true })
  }
  if (input.action !== 'send') return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  if (draft.status !== 'draft' && draft.status !== 'failed') {
    return NextResponse.json({ error: `Draft is ${draft.status}` }, { status: 409 })
  }
  const body = typeof input.body === 'string' ? input.body.trim().slice(0, 20_000) : ''
  if (!body) return NextResponse.json({ error: '回复是空的' }, { status: 400 })
  if (/\[(请补充|please add)[^\]]*\]/i.test(body)) {
    return NextResponse.json({ error: '草稿里还有 [请补充] 没填' }, { status: 400 })
  }

  const { account } = draft.message
  const to = draft.toAddrs.filter((a) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a))
  if (to.length === 0) return NextResponse.json({ error: 'No recipient' }, { status: 400 })
  const now = new Date()

  if (account.kind === 'cloudflare') {
    if (!RESEND_KEY) return NextResponse.json({ error: 'support@ 发信还没配置（RESEND_API_KEY）' }, { status: 501 })
    const ref = angle(draft.message.messageId)
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${RESEND_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: `${DOMAIN_NAME} <${account.address}>`,
        to,
        subject: draft.subject ?? '',
        text: body,
        headers: { 'In-Reply-To': ref, References: ref },
      }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null)
    const ok = res?.ok === true
    let error: string | null = null
    if (!ok) {
      try {
        error = String(((await res?.json()) as { message?: unknown })?.message ?? `HTTP ${res?.status ?? '—'}`).slice(0, 300)
      } catch {
        error = `HTTP ${res?.status ?? '—'}`
      }
    }
    const saved = await db.mailDraft.update({
      where: { id: draft.id },
      data: ok ? { body, status: 'sent', sentAt: now, approvedAt: now, error: null } : { body, status: 'failed', error },
    })
    await db.agentAction.create({
      data: { agent: 'jason', action: 'send_reply', target: to.join(', '), detail: ok ? 'resend' : `resend: ${error}`, approved: true },
    })
    if (ok) await markDone(draft.message.id)
    return NextResponse.json(saved, { status: ok ? 200 : 502 })
  }

  // Gmail / Yahoo: mail-sync sends it.
  if (draft.message.imapUid === null) return NextResponse.json({ error: 'This message cannot be replied to from Kero Office' }, { status: 400 })
  const saved = await db.mailDraft.update({
    where: { id: draft.id },
    data: { body, status: 'sending', approvedAt: now, error: null },
  })
  await db.mailCommand.create({ data: { kind: 'send_mail', arg: draft.id, messageId: draft.message.id } })
  await db.agentAction.create({
    data: { agent: 'jason', action: 'send_reply', target: to.join(', '), detail: account.kind, approved: true },
  })
  await signalCommands()
  return NextResponse.json(saved)
}
