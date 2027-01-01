import type { Prisma } from '@/lib/generated/prisma/client'

// The mailbox views in the sidebar. Inbox mail is split into four "spaces":
// people, needs-action, notifications and promotions. Muse labels decide when
// present; otherwise the sender address and the List-Unsubscribe header do.

// 'inbox' (all inbox mail) is used with a label, e.g. one of Jason's own categories.
export const VIEWS = ['people', 'action', 'notify', 'promo', 'inbox', 'starred', 'sent', 'junk', 'trash'] as const
export type View = (typeof VIEWS)[number]
export const SPACES = ['people', 'action', 'notify', 'promo'] as const

const PEOPLE_LABELS = ['Lock 用户', '个人', '学校', '工作', '社交']
const NOTIFY_LABELS = ['通知', '账单', '预约', '验证码', '开发', 'Apple 审核', '订单物流']
const PROMO_LABELS = ['购物与推广']

// Automated senders (receipts, alerts, notifications)
const NOTIFY_ADDR = [
  'noreply', 'no-reply', 'no_reply', 'donotreply', 'do-not-reply', 'notification', 'notify',
  'alert', 'mailer-daemon', 'postmaster', 'billing', 'invoice', 'receipt', 'security',
  'account@', 'accounts@', 'verify', 'support@', 'help@', 'service@', 'calendar',
  'auto-confirm', 'confirm', 'order', 'shipment', 'shipping', 'delivery', 'tracking', 'digest',
  'updates@', 'update@', 'mailer@', 'bounce', 'automated', 'robot', 'statements', 'payments',
]
// Bulk / marketing senders
const PROMO_ADDR = ['news', 'marketing', 'promo', 'offer', 'deals', 'hello@', 'info@', 'team@']

const anyAddr = (parts: string[]): Prisma.MailMessageWhereInput[] =>
  parts.map((p) => ({ fromAddr: { contains: p, mode: 'insensitive' as const } }))

// Machines, whatever the AI's label says: a no-reply address, or bulk mail (it carries List-Unsubscribe). The AI
// sometimes calls these 个人 / 社交 (an iCloud storage alert, Hinge's suggestions); they still never count as 人.
const MACHINE_ADDR = ['noreply', 'no-reply', 'no_reply', 'donotreply', 'do-not-reply', 'notification', 'mailer-daemon', 'postmaster']
const isMachine: Prisma.MailMessageWhereInput = { OR: [{ listUnsubscribe: { not: null } }, ...anyAddr(MACHINE_ADDR)] }
const isPeopleLabelled: Prisma.MailMessageWhereInput = { AND: [{ labels: { hasSome: PEOPLE_LABELS } }, { NOT: isMachine }] }
const isNotify: Prisma.MailMessageWhereInput = {
  AND: [
    { NOT: isPeopleLabelled },
    { OR: [{ labels: { hasSome: NOTIFY_LABELS } }, { category: { in: ['updates', 'forums'] } }, ...anyAddr(NOTIFY_ADDR)] },
  ],
}
const isPromo: Prisma.MailMessageWhereInput = {
  AND: [
    { NOT: isPeopleLabelled },
    { NOT: isNotify },
    {
      OR: [
        { labels: { hasSome: PROMO_LABELS } },
        { category: { in: ['promotions', 'social'] } },
        { listUnsubscribe: { not: null } },
        ...anyAddr(PROMO_ADDR),
      ],
    },
  ],
}
const isPeople: Prisma.MailMessageWhereInput = {
  OR: [isPeopleLabelled, { AND: [{ NOT: isNotify }, { NOT: isPromo }] }],
}

/**
 * Where-clause for a view (owner and search filters are added by the caller). `own` = the names of Jason's own
 * categories: mail sorted into one of them lives there, not also in 人 / 通知 / 推广 (要回的 still shows it).
 */
export function viewWhere(view: View, own: string[] = []): Prisma.MailMessageWhereInput {
  const inbox: Prisma.MailMessageWhereInput = { folder: 'inbox', trashedAt: null }
  const notOwn: Prisma.MailMessageWhereInput[] = own.length ? [{ NOT: { labels: { hasSome: own } } }] : []
  switch (view) {
    case 'people':
      return { AND: [inbox, isPeople, ...notOwn] }
    case 'action':
      return { AND: [inbox, { labels: { has: '需要处理' } }] }
    case 'notify':
      return { AND: [inbox, isNotify, ...notOwn] }
    case 'promo':
      return { AND: [inbox, isPromo, ...notOwn] }
    case 'inbox':
      return inbox
    case 'starred':
      return { starred: true, trashedAt: null }
    case 'sent':
      return { folder: 'sent', trashedAt: null }
    case 'junk':
      return { folder: 'junk', trashedAt: null }
    case 'trash':
      return { trashedAt: { not: null } }
  }
}

/** The list a person is looking at: a view, optionally one mailbox, one label and a search. */
export type ListFilter = { view: View; accountId?: string | null; label?: string | null; q?: string | null; own?: string[] }

export function parseFilter(get: (k: string) => unknown): ListFilter {
  const str = (k: string) => {
    const v = get(k)
    return typeof v === 'string' && v ? v : null
  }
  const v = str('view') ?? 'people'
  return {
    view: (VIEWS as readonly string[]).includes(v) ? (v as View) : 'people',
    accountId: str('account'),
    label: str('label'),
    q: str('q')?.slice(0, 100) ?? null,
  }
}

/** Where-clause for that list, for one owner. Shared by the list itself and "mark all read". */
export function listWhere(userId: string, f: ListFilter): Prisma.MailMessageWhereInput {
  return {
    AND: [
      { account: { userId } },
      viewWhere(f.view, f.label ? [] : (f.own ?? [])),
      ...(f.accountId ? [{ accountId: f.accountId }] : []),
      ...(f.label ? [{ labels: { has: f.label } }] : []),
      ...(f.q
        ? [{ OR: (['subject', 'fromAddr', 'fromName', 'snippet'] as const).map((k) => ({ [k]: { contains: f.q as string, mode: 'insensitive' as const } })) }]
        : []),
    ],
  }
}
