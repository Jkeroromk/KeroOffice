import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@/lib/generated/prisma/client'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { mailAi } from '@/lib/mail/muse'
import { SPACES, listWhere, parseFilter, viewWhere } from '@/lib/mail/views'

// Unified inbox for the Mail page. Owner only.
// GET /api/mail/messages?view=people|action|notify|promo|starred|sent|junk|trash
//                        &account=<id>&label=<name>&q=<text>&cursor=<message id>

const UNREAD_DAYS = 30

/** Jason's own categories with their recent unread counts (in the mailbox being looked at). */
async function categoryList(userId: string, accountId: string | null) {
  const cats = await db.mailCategory.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, prompt: true } })
  const since = new Date(Date.now() - UNREAD_DAYS * 86_400_000)
  return Promise.all(
    cats.map(async (c) => ({
      ...c,
      unread: await db.mailMessage.count({
        where: {
          AND: [
            { account: { userId } },
            viewWhere('inbox'),
            { labels: { has: c.name } },
            { readAt: null },
            { receivedAt: { gte: since } },
            ...(accountId ? [{ accountId }] : []),
          ],
        },
      }),
    })),
  )
}

export async function GET(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const url = new URL(req.url)
  const filter = parseFilter((k) => url.searchParams.get(k))
  const { view } = filter
  const accountId = filter.accountId ?? null
  const cursor = url.searchParams.get('cursor')
  // Mail in one of Jason's own categories is listed there, not also in 人 / 通知 / 推广.
  const own = (await db.mailCategory.findMany({ where: { userId }, select: { name: true } })).map((c) => c.name)
  const where = listWhere(userId, { ...filter, own })

  // Badges count recent unread mail only: years of never-opened newsletters are not news.
  const since = new Date(Date.now() - UNREAD_DAYS * 86_400_000)
  const recentUnread = (extra: Prisma.MailMessageWhereInput[]): Prisma.MailMessageWhereInput => ({
    AND: [{ account: { userId } }, { readAt: null }, { receivedAt: { gte: since } }, ...extra],
  })
  const [messages, accounts, unread, perAccount] = await Promise.all([
    db.mailMessage.findMany({
      where,
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: 51,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        threadKey: true,
        fromAddr: true,
        fromName: true,
        subject: true,
        snippet: true,
        summary: true,
        labels: true,
        importance: true,
        receivedAt: true,
        readAt: true,
        starred: true,
        folder: true,
        hasBody: true,
        account: { select: { id: true, kind: true, address: true } },
        // 已回复 on the row: the newest reply sent from Kero Office
        drafts: { where: { status: 'sent' }, select: { sentAt: true }, orderBy: { sentAt: 'desc' }, take: 1 },
      },
    }),
    db.mailAccount.findMany({
      where: { userId },
      select: { id: true, kind: true, address: true, lastSyncedAt: true, lastError: true, backfillDone: true },
      orderBy: { createdAt: 'asc' },
    }),
    // Unread counts for the sidebar (only on the first page)
    cursor
      ? Promise.resolve(null)
      : Promise.all(
          // ...for the mailbox being looked at
          [...SPACES, 'junk' as const].map((s) =>
            db.mailMessage.count({ where: recentUnread([viewWhere(s, own), ...(accountId ? [{ accountId }] : [])]) }),
          ),
        ),
    // ...and per mailbox, for the mailbox list (inbox mail only: not sent / junk / trash)
    cursor
      ? Promise.resolve(null)
      : db.mailMessage.groupBy({
          by: ['accountId'],
          where: recentUnread([{ OR: [...SPACES.map((s) => viewWhere(s, own)), ...(own.length ? [{ AND: [viewWhere('inbox'), { labels: { hasSome: own } }] }] : [])] }]),
          _count: { _all: true },
        }),
  ])

  const hasMore = messages.length > 50
  return NextResponse.json({
    muse: mailAi() !== null,
    ai: mailAi(),
    view,
    accounts,
    unread: unread ? Object.fromEntries([...SPACES, 'junk'].map((s, i) => [s, unread[i]])) : null,
    accountUnread: perAccount ? Object.fromEntries(perAccount.map((r) => [r.accountId, r._count._all])) : null,
    categories: cursor ? null : await categoryList(userId, accountId),
    messages: messages.slice(0, 50).map(({ drafts, ...m }) => ({ ...m, repliedAt: drafts[0]?.sentAt ?? null })),
    nextCursor: hasMore ? messages[49].id : null,
  })
}
