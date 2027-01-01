import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { publicHttpUrl, safeRequest } from '@/lib/net/safe-fetch'
import { blockTarget, domainRuleFor, isBlocked, isDomainRule, ruleKeys } from '@/lib/mail/block'
import { signalCommands } from '@/lib/mail/relay'

// Subscriptions page: shopping / promo / newsletter senders, grouped by sender.
//
// GET  /api/mail/subscriptions
// GET  /api/mail/subscriptions?q=shop   any sender (not only promos) whose address or name matches, to 拉黑
// POST /api/mail/subscriptions { fromAddr, action: 'unsubscribe' | 'trash_rule' | 'keep' | 'undo', trashExisting?: boolean }
//      trash_rule is 拉黑: fromAddr may also be a whole domain, '@shop.com' (lib/mail/block.ts)
//
// Senders already dealt with (unsubscribed, auto-trash or kept) come back in
// `handled`, not in `senders`, so they do not reappear in the to-do list.
//
// Unsubscribing only ever uses the sender's own List-Unsubscribe header with
// List-Unsubscribe-Post: List-Unsubscribe=One-Click (RFC 8058): Kero Office sends that
// POST from the server. It never opens links from the message body, and never
// sends a GET (GETs can be tracking links and confirm the address is read).
//
// Many senders' one-click endpoints are broken or expired (404, 405, 419...).
// Then the sender is put on auto-trash anyway (the point was not to see their
// mail) and the reply carries the sender's own unsubscribe page, for Jason to
// finish in his browser if he wants. A 3xx is NOT success: it usually means a
// login/confirmation page, so only 200/202/204 count as unsubscribed.
//
// mailto: unsubscribe is sent for real: a MailDraft + send_mail command makes
// mail-sync send it from the account that received the mail (same chain as an
// approved reply). Blocking/unsubscribing also creates a parent-domain rule
// (@shop.com catches @em.shop.com; public mailbox domains stay exact-address),
// and trashing existing mail queues IMAP trash commands so Gmail/Yahoo agree.

export const runtime = 'nodejs'

const DAY = 86_400_000

type Method = 'one_click' | 'mailto' | 'none'

function parseHeader(header: string | null): { https: string[]; mailto: string[] } {
  const out = { https: [] as string[], mailto: [] as string[] }
  if (!header) return out
  const re = /<([^>]+)>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(header)) !== null) {
    const v = m[1].trim()
    if (v.toLowerCase().startsWith('https://')) out.https.push(v)
    else if (v.toLowerCase().startsWith('mailto:')) out.mailto.push(v)
  }
  return out
}

function methodOf(listUnsubscribe: string | null, post: string | null): Method {
  const { https, mailto } = parseHeader(listUnsubscribe)
  if (https.length && /list-unsubscribe=one-click/i.test(post ?? '')) return 'one_click'
  if (mailto.length) return 'mailto'
  return 'none'
}

/** Refuse anything that is not a public https host (no IPs, no internal names). */
// One-click unsubscribe (RFC 8058) only goes to public https hosts; lib/net/safe-fetch.ts checks the
// address the host really resolves to, so a List-Unsubscribe header cannot aim the server at a private network.
const safeTarget = (raw: string): URL | null => publicHttpUrl(raw, ['https:'])

/** 拉黑 search: the newest message of each sender whose address or name contains q, from all of this user's mail. */
async function searchSenders(userId: string, q: string) {
  const rows = await db.mailMessage.findMany({
    where: {
      account: { userId },
      folder: { not: 'sent' },
      OR: [{ fromAddr: { contains: q, mode: 'insensitive' } }, { fromName: { contains: q, mode: 'insensitive' } }],
    },
    select: { fromAddr: true, fromName: true, receivedAt: true, account: { select: { kind: true, address: true } } },
    orderBy: { receivedAt: 'desc' },
    distinct: ['fromAddr'],
    take: 20,
  })
  const rules = await db.mailSenderRule.findMany({
    where: { userId, fromAddr: { in: rows.flatMap((r) => ruleKeys(r.fromAddr)) } },
    select: { fromAddr: true, action: true },
  })
  const ruleBy = new Map(rules.map((r) => [r.fromAddr, r.action]))
  return rows.map((r) => ({
    fromAddr: r.fromAddr,
    fromName: r.fromName,
    account: r.account.kind === 'cloudflare' ? r.account.address : r.account.kind,
    lastReceived: r.receivedAt.toISOString(),
    rule: ruleBy.get(r.fromAddr) ?? (ruleKeys(r.fromAddr).some((k) => ruleBy.get(k) === 'trash') ? 'trash' : null),
  }))
}

export async function GET(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 100)
  if (q) return NextResponse.json({ results: q.length < 2 ? [] : await searchSenders(userId, q) })

  const since = new Date(Date.now() - 90 * DAY)
  const rows = await db.mailMessage.findMany({
    where: {
      account: { userId },
      folder: { not: 'sent' },
      OR: [{ listUnsubscribe: { not: null } }, { labels: { hasSome: ['购物与推广', 'promo'] } }],
      receivedAt: { gte: since },
    },
    select: {
      fromAddr: true,
      fromName: true,
      readAt: true,
      receivedAt: true,
      listUnsubscribe: true,
      listUnsubscribePost: true,
      account: { select: { kind: true, address: true } },
    },
    orderBy: { receivedAt: 'desc' },
    take: 5000,
  })

  const rules = await db.mailSenderRule.findMany({ where: { userId }, select: { fromAddr: true, action: true } })
  const ruleBy = new Map(rules.map((r) => [r.fromAddr, r.action]))

  const bySender = new Map<
    string,
    {
      fromAddr: string
      fromName: string | null
      account: string
      count90d: number
      opened90d: number
      lastReceived: string
      lastOpened: string | null
      method: Method
      rule: string | null
    }
  >()
  for (const r of rows) {
    let s = bySender.get(r.fromAddr)
    if (!s) {
      s = {
        fromAddr: r.fromAddr,
        fromName: r.fromName,
        account: r.account.kind === 'cloudflare' ? r.account.address : r.account.kind,
        count90d: 0,
        opened90d: 0,
        lastReceived: r.receivedAt.toISOString(),
        lastOpened: null,
        // Newest message first, so this is the sender's current header.
        method: methodOf(r.listUnsubscribe, r.listUnsubscribePost),
        rule: ruleBy.get(r.fromAddr) ?? (ruleKeys(r.fromAddr).some((k) => ruleBy.get(k) === 'trash') ? 'trash' : null),
      }
      bySender.set(r.fromAddr, s)
    }
    s.count90d++
    if (r.readAt) {
      s.opened90d++
      if (!s.lastOpened || r.readAt.toISOString() > s.lastOpened) s.lastOpened = r.readAt.toISOString()
    }
  }

  const all = Array.from(bySender.values()).map((s) => ({
    ...s,
    perMonth: Math.round(s.count90d / 3),
    suggested: s.rule === null && s.count90d >= 3 && s.opened90d === 0,
  }))
  const senders = all
    .filter((s) => s.rule === null)
    .sort((a, b) => Number(b.suggested) - Number(a.suggested) || b.count90d - a.count90d)
  const handled = all.filter((s) => s.rule !== null).sort((a, b) => b.lastReceived.localeCompare(a.lastReceived))
  // Rules for senders not in this 90-day promo list (拉黑 from the search, whole domains): still listed, so they can be undone.
  const listed = new Set(all.map((s) => s.fromAddr))
  const rest = await db.mailSenderRule.findMany({ where: { userId, fromAddr: { notIn: Array.from(listed) } }, orderBy: { createdAt: 'desc' } })
  for (const r of rest)
    handled.push({
      fromAddr: r.fromAddr,
      fromName: null,
      account: '',
      count90d: 0,
      opened90d: 0,
      perMonth: 0,
      lastReceived: r.createdAt.toISOString(),
      lastOpened: null,
      method: 'none',
      rule: r.action,
      suggested: false,
    })

  return NextResponse.json({ senders, handled })
}

export async function POST(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { fromAddr?: unknown; action?: unknown; trashExisting?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const raw = typeof body.fromAddr === 'string' ? body.fromAddr.toLowerCase().slice(0, 320) : ''
  const action = body.action
  if (!raw || !['unsubscribe', 'trash_rule', 'keep', 'undo'].includes(action as string)) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  // A whole '@domain' can only be blocked (and unblocked); everything else names one address, as before.
  const ruleTarget = blockTarget(raw)
  if (ruleTarget && isDomainRule(ruleTarget) && action !== 'trash_rule' && action !== 'undo') {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  if (action === 'trash_rule' && !ruleTarget) return NextResponse.json({ error: 'Not an address or @domain' }, { status: 400 })
  const fromAddr = ruleTarget ?? raw

  if (action === 'undo') {
    // Back to the list. (An unsubscribe already sent to the sender cannot be taken back.)
    // Undo removes the domain rule created alongside it too, else the sender stays blocked.
    const dom = isDomainRule(fromAddr) ? null : domainRuleFor(fromAddr)
    await db.mailSenderRule.deleteMany({ where: { userId, fromAddr: { in: dom ? [fromAddr, dom] : [fromAddr] } } })
    return NextResponse.json({ ok: true })
  }

  const now = new Date()

  // Block at domain level too (unless public mailbox): senders rotate promo@ / @em. / @e.
  // variants, an exact-address rule alone lets the same sender straight back in.
  const addTrashRules = async (target: string) => {
    const targets = [target]
    if (!isDomainRule(target)) {
      const dom = domainRuleFor(target)
      if (dom) targets.push(dom)
    }
    for (const t of targets)
      await db.mailSenderRule.upsert({
        where: { userId_fromAddr: { userId, fromAddr: t } },
        create: { userId, fromAddr: t, action: 'trash' },
        update: { action: 'trash' },
      })
    return targets
  }

  // Trash existing mail for real: mark locally AND queue IMAP trash commands (batched),
  // so Gmail/Yahoo inboxes agree instead of the mail only vanishing inside Kero Office.
  // Domain targets match subdomains too (fromAddr endsWith '@parent' misses @em.parent,
  // so widen the DB filter to the parent suffix and re-check with ruleKeys in memory).
  const TRASH_BATCH = 500
  const trashOld = async () => {
    if (body.trashExisting !== true) return 0
    const domain = isDomainRule(fromAddr) ? fromAddr.slice(1) : domainRuleFor(fromAddr)?.slice(1)
    const where = {
      account: { userId },
      trashedAt: null,
      starred: false,
      ...(domain
        ? { OR: [{ fromAddr }, { fromAddr: { endsWith: `@${domain}` } }, { fromAddr: { endsWith: `.${domain}` } }] }
        : { fromAddr }),
    }
    const rules = new Set(domain ? [fromAddr, `@${domain}`] : [fromAddr])
    let total = 0
    for (;;) {
      const batch = await db.mailMessage.findMany({
        where,
        select: { id: true, fromAddr: true, imapUid: true },
        take: TRASH_BATCH,
      })
      const hit = batch.filter((m) => isBlocked(m.fromAddr, rules))
      if (!hit.length) break
      await db.mailMessage.updateMany({ where: { id: { in: hit.map((m) => m.id) } }, data: { trashedAt: now } })
      const commands = hit.filter((m) => m.imapUid !== null).map((m) => ({ kind: 'trash', messageId: m.id }))
      if (commands.length) await db.mailCommand.createMany({ data: commands })
      total += hit.length
      if (batch.length < TRASH_BATCH) break
    }
    if (total) await signalCommands()
    return total
  }

  if (action === 'keep' || action === 'trash_rule') {
    if (action === 'trash_rule') await addTrashRules(fromAddr)
    else
      await db.mailSenderRule.upsert({
        where: { userId_fromAddr: { userId, fromAddr } },
        create: { userId, fromAddr, action: 'keep' },
        update: { action: 'keep' },
      })
    const trashed = action === 'trash_rule' ? await trashOld() : 0
    await db.agentAction.create({
      data: { agent: 'jason', action: action === 'keep' ? 'keep_sender' : 'trash_rule', target: fromAddr, approved: true },
    })
    return NextResponse.json({ ok: true, trashed })
  }

  // action === 'unsubscribe'
  const latest = await db.mailMessage.findFirst({
    where: { account: { userId }, fromAddr, listUnsubscribe: { not: null } },
    orderBy: { receivedAt: 'desc' },
    select: { id: true, listUnsubscribe: true, listUnsubscribePost: true, account: { select: { kind: true } } },
  })
  const method = methodOf(latest?.listUnsubscribe ?? null, latest?.listUnsubscribePost ?? null)

  if (method === 'none' || !latest) {
    return NextResponse.json({ ok: false, method, hint: 'Use trash_rule for this sender' }, { status: 409 })
  }

  // mailto: unsubscribe: send it for real through the approved-reply chain — a MailDraft in
  // 'sending' state plus a send_mail command; mail-sync sends from the receiving account.
  if (method === 'mailto') {
    const rawMailto = parseHeader(latest.listUnsubscribe).mailto[0]
    const parsed = parseMailto(rawMailto)
    if (!parsed) return NextResponse.json({ ok: false, method, error: 'Bad mailto unsubscribe' }, { status: 422 })
    if (latest.account.kind === 'cloudflare')
      return NextResponse.json({ ok: false, method, hint: 'Use trash_rule for this sender' }, { status: 409 })
    const draft = await db.mailDraft.create({
      data: {
        messageId: latest.id,
        author: 'jason',
        status: 'sending',
        approvedAt: now,
        toAddrs: [parsed.to],
        subject: parsed.subject || 'unsubscribe',
        body: parsed.body || 'unsubscribe',
      },
    })
    await db.mailCommand.create({ data: { kind: 'send_mail', messageId: latest.id, arg: draft.id } })
    await signalCommands()
    await db.agentAction.create({
      data: { agent: 'jason', action: 'unsubscribe', target: fromAddr, detail: `mailto ${parsed.to}`, approved: true },
    })
    await addTrashRules(fromAddr)
    const trashed = await trashOld()
    return NextResponse.json({ ok: true, method, sent: 'queued', trashed })
  }

  const target = parseHeader(latest.listUnsubscribe).https.map(safeTarget).find(Boolean)
  if (!target) return NextResponse.json({ ok: false, error: 'Unsafe unsubscribe URL' }, { status: 422 })

  const post = () =>
    safeRequest(target, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: '*/*',
        // Some senders' firewalls turn away requests without a browser-like agent.
        'user-agent': 'Mozilla/5.0 (compatible; KeroOffice/1.0; RFC 8058 one-click unsubscribe)',
      },
      body: 'List-Unsubscribe=One-Click',
      timeoutMs: 10_000,
      maxBytes: 200_000,
    }).then(
      (r) => r.status,
      () => 0,
    )
  let status = await post()
  if (status === 0 || status === 429 || status >= 500) status = await post() // one retry for hiccups
  // Only a plain success counts. 3xx is a login/confirmation page we did not complete,
  // other 2xx/4xx are the sender's broken endpoint: both go to fallback, honestly.
  const ok = status === 200 || status === 202 || status === 204

  await db.agentAction.create({
    data: { agent: 'jason', action: 'unsubscribe', target: fromAddr, detail: `HTTP ${status}`, approved: true },
  })
  // Either way, anything still coming from this sender (or its domain variants) goes to trash.
  await addTrashRules(fromAddr)
  const trashed = await trashOld()
  if (ok) return NextResponse.json({ ok, status, trashed })
  return NextResponse.json({
    ok,
    status,
    trashed,
    fallback: 'trash',
    page: target.toString(),
    hint: status >= 300 && status < 400 ? 'Sender redirected to a confirmation page; finish there if you want' : undefined,
  })
}

/** Parse a List-Unsubscribe mailto: address plus optional subject/body. Null if not a plain address. */
function parseMailto(raw: string): { to: string; subject: string; body: string } | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'mailto:') return null
    const to = decodeURIComponent(url.pathname).trim().toLowerCase()
    if (!blockTarget(to) || isDomainRule(to)) return null
    const subject = (url.searchParams.get('subject') ?? '').slice(0, 200)
    const body = (url.searchParams.get('body') ?? '').slice(0, 1000)
    return { to, subject, body }
  } catch {
    return null
  }
}
