import { db } from '@/lib/db'

// Shared by the send route and /api/mail/commands (mail-sync sends Gmail / Yahoo replies).

export const PERSONAL_NAME = (process.env.MAIL_FROM_NAME ?? process.env.OWNER_NAME ?? '').trim()
export const DOMAIN_NAME = (process.env.MAIL_DOMAIN_FROM_NAME ?? 'Kero Lock').trim()

export const NEEDS_ACTION = '需要处理'
export const DONE = '已处理'

/** A reply went out: the message is dealt with (off 需要处理). */
export async function markDone(messageId: string) {
  const m = await db.mailMessage.findUnique({ where: { id: messageId }, select: { labels: true } })
  if (!m || !m.labels.includes(NEEDS_ACTION)) return
  await db.mailMessage.update({
    where: { id: messageId },
    data: { labels: { set: [...m.labels.filter((l) => l !== NEEDS_ACTION && l !== DONE), DONE] } },
  })
}

export const angle = (id: string) => `<${id.trim().replace(/^<|>$/g, '')}>`

/** What mail-sync needs to send a draft (used by /api/mail/commands). */
export async function draftForSending(draftId: string) {
  const d = await db.mailDraft.findUnique({
    where: { id: draftId },
    select: {
      id: true,
      body: true,
      subject: true,
      toAddrs: true,
      status: true,
      message: { select: { messageId: true, account: { select: { kind: true } } } },
    },
  })
  if (!d || d.status !== 'sending') return null
  const ref = angle(d.message.messageId)
  return {
    fromName: d.message.account.kind === 'cloudflare' ? DOMAIN_NAME : PERSONAL_NAME,
    to: d.toAddrs,
    subject: d.subject ?? '',
    body: d.body,
    inReplyTo: ref,
    references: ref,
  }
}
