import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { verifySignature } from '@/lib/mail/signature'
import { isReplay } from '@/lib/mail/replay'
import { ownerId } from '@/lib/mail/owner'
import { museEnabled, runMuse } from '@/lib/mail/muse'
import { logActivity } from '@/lib/live/activity'
import { type AttachmentInfo, parseAttachments, parseHtml } from '@/lib/mail/attachments'
import { htmlToText } from '@/lib/mail/text'
import { isBlocked, ruleKeys } from '@/lib/mail/block'

// Receives parsed messages from mail-sync (Gmail / Yahoo over IMAP, up to 100 per
// request during backfill) or mail-inbound (Cloudflare Email Worker for
// your own domain, one at a time). Public route in middleware.ts: the HMAC signature
// is the only way in.

export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_BODY_BYTES = 4_000_000
const MAX_TEXT_CHARS = 200_000
const MAX_BATCH = 100

const KINDS_BY_SOURCE = {
  'mail-sync': ['gmail', 'yahoo'],
  'mail-inbound': ['cloudflare'],
} as const

const FOLDERS = ['inbox', 'sent', 'junk'] as const

type Msg = {
  messageId: string
  inReplyTo: string | null
  references: string[]
  from: { address: string; name: string | null }
  to: string[]
  subject: string
  text: string | null
  html: string | null
  attachments: AttachmentInfo[] | null
  rich: boolean // HTML was looked for (even if there was none)
  hasBody: boolean
  receivedAt: string
  rawKey: string | null
  listUnsubscribe: string | null
  listUnsubscribePost: string | null
  folder: (typeof FOLDERS)[number]
  category: string | null
  seen: boolean | null // null: unknown (Worker), leave as is
  flagged: boolean | null
  imap: { mailbox: string; uid: number; uidValidity: string } | null
}

type FlagUpdate = { mailbox: string; uid: number; seen: boolean | null; flagged: boolean | null; gone: boolean }

const str = (v: unknown, max = 1000): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : null
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)

function parseMessage(message: any): Msg | null {
  if (!message || typeof message !== 'object') return null
  const messageId = str(message.messageId, 998)
  const fromAddress = str(message.from?.address, 320)
  const receivedAt = str(message.receivedAt, 40)
  if (!messageId || !fromAddress || !receivedAt || Number.isNaN(Date.parse(receivedAt))) return null
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 100) : []
  const folder = FOLDERS.includes(message.folder) ? message.folder : 'inbox'
  const imap =
    message.imap &&
    str(message.imap.mailbox, 300) &&
    Number.isInteger(message.imap.uid) &&
    str(message.imap.uidValidity, 40)
      ? { mailbox: message.imap.mailbox, uid: message.imap.uid, uidValidity: message.imap.uidValidity }
      : null
  const html = parseHtml(message.html)
  const text =
    typeof message.text === 'string' && message.text.trim()
      ? message.text.slice(0, MAX_TEXT_CHARS)
      : html
        ? htmlToText(html).slice(0, MAX_TEXT_CHARS)
        : typeof message.text === 'string'
          ? message.text
          : null
  return {
    messageId,
    inReplyTo: str(message.inReplyTo, 998),
    references: strings(message.references),
    from: { address: fromAddress.toLowerCase(), name: str(message.from?.name, 320) },
    to: strings(message.to),
    subject: typeof message.subject === 'string' ? message.subject.slice(0, 998) : '',
    text,
    html,
    attachments: parseAttachments(message.attachments),
    rich: message.rich === true || typeof message.html === 'string',
    hasBody: message.hasBody === false ? false : true,
    receivedAt,
    rawKey: str(message.rawKey, 500),
    listUnsubscribe: str(message.listUnsubscribe, 2000),
    listUnsubscribePost: str(message.listUnsubscribePost, 200),
    folder,
    category: ['personal', 'social', 'promotions', 'updates', 'forums'].includes(message.category) ? message.category : null,
    seen: bool(message.seen),
    flagged: bool(message.flagged),
    imap,
  }
}

function parseFlagUpdate(u: any): FlagUpdate | null {
  if (!u || !str(u.mailbox, 300) || !Number.isInteger(u.uid)) return null
  return { mailbox: u.mailbox, uid: u.uid, seen: bool(u.seen), flagged: bool(u.flagged), gone: u.gone === true }
}

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: 'Too large' }, { status: 413 })

  const source = verifySignature(req.headers, raw)
  if (!source) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })

  const userId = ownerId()
  if (!userId) return NextResponse.json({ error: 'ALLOWED_USER_ID not set' }, { status: 500 })

  let body: any
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }

  const kind = str(body?.account?.kind, 20)
  const address = str(body?.account?.address, 320)?.toLowerCase()
  if (!kind || !address) return NextResponse.json({ error: 'Bad account' }, { status: 400 })
  const allowed: readonly string[] = KINDS_BY_SOURCE[source]
  if (!allowed.includes(kind)) {
    return NextResponse.json({ error: 'Account kind not allowed for this source' }, { status: 403 })
  }

  const rawMessages: unknown[] = Array.isArray(body.messages) ? body.messages : body.message ? [body.message] : []
  if (rawMessages.length > MAX_BATCH) return NextResponse.json({ error: 'Batch too large' }, { status: 413 })
  const messages = rawMessages.map(parseMessage)
  if (messages.some((m) => m === null)) return NextResponse.json({ error: 'Bad message' }, { status: 400 })

  const flagUpdates = (Array.isArray(body.flagUpdates) ? body.flagUpdates.slice(0, 500) : [])
    .map(parseFlagUpdate)
    .filter((u: FlagUpdate | null): u is FlagUpdate => u !== null)

  // Database trouble (quota exhausted, compute asleep, ...) must not look like
  // a plain 500: mail-sync reads 503 + Retry-After as "stop re-sending this
  // batch for a while" instead of retrying it on every IMAP event.
  let created = 0
  try {
    const now = new Date()
    const account = await db.mailAccount.upsert({
      where: { address },
      create: { userId, kind, address, lastSyncedAt: now, backfillDone: body.backfillDone === true },
      update: { lastSyncedAt: now, lastError: null, ...(body.backfillDone === true ? { backfillDone: true } : {}) },
    })

    const trashRules = new Set(
      (
        await db.mailSenderRule.findMany({
          // one address, or its whole @domain (拉黑, lib/mail/block.ts)
          where: { userId, action: 'trash', fromAddr: { in: (messages as Msg[]).flatMap((m) => ruleKeys(m.from.address)) } },
          select: { fromAddr: true },
        })
      ).map((r) => r.fromAddr),
    )

    for (const m of messages as Msg[]) {
      const existing = await db.mailMessage.findUnique({
        where: { accountId_messageId: { accountId: account.id, messageId: m.messageId } },
        select: { id: true, readAt: true, hasBody: true, richAt: true, trashedAt: true, starred: true },
      })
      const flags = {
        ...(m.seen === true && !existing?.readAt ? { readAt: now } : {}),
        ...(m.seen === false ? { readAt: null } : {}),
        ...(m.flagged !== null ? { starred: m.flagged } : {}),
      }
      const imap = m.imap
        ? { imapMailbox: m.imap.mailbox, imapUid: m.imap.uid, imapUidValidity: m.imap.uidValidity }
        : {}

      // Blocked sender (exact, domain or parent-domain rule): metadata only, no body stored,
      // and the update branch checks the blocklist too — a sender blocked after some mail
      // already arrived must not keep refilling bodies on resync.
      const blocked = isBlocked(m.from.address, trashRules)

      if (existing) {
        await db.mailMessage.update({
          where: { id: existing.id },
          data: {
            ...flags,
            ...imap,
            folder: m.folder,
            ...(m.category ? { category: m.category } : {}),
            ...(blocked && !existing.trashedAt && !existing.starred ? { trashedAt: now } : {}),
            // A later full fetch fills in the body of a headers-only message.
            ...(!blocked && !existing.hasBody && m.hasBody && m.text !== null
              ? { bodyText: m.text, hasBody: true, snippet: m.text.replace(/\s+/g, ' ').trim().slice(0, 200) }
              : {}),
            ...(!blocked && !existing.richAt && m.rich ? { bodyHtml: m.html, richAt: now } : {}),
            ...(!blocked && m.attachments ? { attachments: m.attachments } : {}),
          },
        })
        continue
      }

      await db.mailMessage.create({
        data: {
          accountId: account.id,
          messageId: m.messageId,
          threadKey: m.references[0] ?? m.inReplyTo ?? m.messageId,
          fromAddr: m.from.address,
          fromName: m.from.name,
          toAddrs: m.to,
          subject: m.subject,
          snippet: blocked ? '' : (m.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
          bodyText: blocked ? null : m.text,
          hasBody: !blocked && m.hasBody && m.text !== null,
          bodyHtml: blocked ? null : m.html,
          richAt: !blocked && m.rich ? now : null,
          ...(!blocked && m.attachments ? { attachments: m.attachments } : {}),
          rawKey: m.rawKey,
          listUnsubscribe: m.listUnsubscribe,
          listUnsubscribePost: m.listUnsubscribePost,
          receivedAt: new Date(m.receivedAt),
          folder: m.folder,
          category: m.category,
          labels: [],
          starred: m.flagged ?? false,
          readAt: m.seen ? now : null,
          trashedAt: blocked ? now : null,
          ...imap,
        },
      })
      created++
    }

    // Flag changes made in Gmail / Yahoo themselves (read, star, deleted there).
    for (const u of flagUpdates) {
      await db.mailMessage.updateMany({
        where: { accountId: account.id, imapMailbox: u.mailbox, imapUid: u.uid },
        data: {
          ...(u.seen === true ? { readAt: now } : {}),
          ...(u.seen === false ? { readAt: null } : {}),
          ...(u.flagged !== null ? { starred: u.flagged } : {}),
          ...(u.gone ? { trashedAt: now } : {}),
        },
      })
    }
  } catch (err) {
    console.error('[mail/ingest] database write failed', err)
    return NextResponse.json(
      { error: 'Temporarily unavailable, retry later' },
      { status: 503, headers: { 'Retry-After': '900' } },
    )
  }

  // Muse: support@ mail arrives one at a time, so label it right away. For
  // mail-sync, `muse: true` tells it to call /api/mail/muse to work through the batch.
  const muse = museEnabled() && created > 0
  // 球球 moved real mail in (mail-sync on the NAS); support@ mail one at a time is not worth a line each.
  if (created > 0 && source !== 'mail-inbound') await logActivity('ops', 'done', `从 ${address} 搬来 ${created} 封新邮件`)
  if (muse && source === 'mail-inbound') {
    try {
      await runMuse(userId, 1)
    } catch (err) {
      console.error('[muse] inbound run failed', err)
    }
  }

  return NextResponse.json({ received: messages.length, created, flagUpdates: flagUpdates.length, muse })
}

