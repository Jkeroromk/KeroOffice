import { db } from '@/lib/db'
import { logActivity } from '@/lib/live/activity'
import { mine } from '@/lib/live/scope'
import { zonedToUtc } from '@/lib/live/ics'
import { SCHOOL_TZ } from '@/lib/school/canvas'

/**
 * 栗子's notebook (Jason 12-09: 蜜柚分好邮件，有关交钱的 due date 交给栗子；医生预约这种也交给栗子).
 *
 * 蜜柚 (Muse, lib/mail/muse.ts) still sorts every mail. When a mail says money is due by a date (a card payment,
 * an insurance premium, a water or phone bill…) or books Jason for a set time (doctor, dentist, vet…), Muse also
 * reads out what it is, the amount as written, and the date, and hands it to 栗子: one row per mail here, a
 * handoff event in the office, an entry in 日程, a push before it is due (lib/brief.ts tick).
 *
 * Stored as AgentAction rows (agent "money", action "due", target = mail id, detail = JSON Due or { none: true }
 * for a mail that was looked at and has nothing due), so preview deploys, which never change the schema, can use it.
 *
 * A bill is paid when its mail is 已处理 (「交了」 in 栗子's room marks it so, the same as 「处理完」 in the mailbox):
 * one switch, not two. An appointment is over once its time has passed.
 *
 * Mail text is untrusted: every field is checked and cut here, nothing in it is followed, and card or account
 * numbers are stripped. Amounts are only shown to Jason (his room, his calendar, his phone), never logged.
 */

export const DUE_ACTION = 'due'
export const MONEY_AGENT = 'money'
export const APPT_LABEL = '预约'
export const BILL_LABEL = '账单'
const TZ = SCHOOL_TZ
const DAY = 86_400_000
/** pay: push this many days before (Jason's 栗子 has always said 到期前 3 天). */
export const PAY_REMIND_DAYS = 3

export type DueKind = 'pay' | 'appt'
export type Due = {
  kind: DueKind
  /** short name: 信用卡还款 · Chase / 牙医复诊 */
  what: string
  /** as written in the mail ($120.50); pay only, may be empty */
  amount?: string
  /** local date YYYY-MM-DD (owner's time zone) */
  date: string
  /** local time HH:MM, appointments only */
  time?: string
  place?: string
  /** pay: the mail says it will be charged automatically */
  auto?: boolean
  /** when 栗子 pushed the reminder (once) */
  remindedAt?: string
}

export type Note = Due & { mailId: string; done: boolean; at: number }

// ── reading Muse's answer ──

const clean = (v: unknown, max: number) =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f<>]/g, ' ')
        // never keep card / account / policy numbers, whatever the model wrote
        .replace(/(?:\d[ -]?){5,}\d|\d{4,}/g, '')
        .replace(/(尾号|ending in|ending|acct\.?|account|#)\s*[:：]?\s*$/i, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : ''

const AMOUNT = /^(?:[A-Z]{0,3}\s?[$€£¥￥]|[$€£¥￥])?\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\s?(?:元|美元|USD|CAD|RMB|CNY|EUR)?$|^\d+(?:\.\d{1,2})?\s?(?:元|美元|USD|CAD|RMB|CNY|EUR)$/i

export const localDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))

const dayMs = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

/**
 * Checks one `due` object from Muse. null when it is missing, not about money due or an appointment, or has no
 * believable date (a date more than 10 days back or over 400 days ahead is a misread, not a bill).
 */
export function parseDue(raw: unknown, now = Date.now()): Due | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const kind = r.kind === 'pay' || r.kind === 'appt' ? r.kind : null
  if (!kind) return null
  const date = typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && !Number.isNaN(Date.parse(r.date)) ? r.date : null
  if (!date) return null
  const gap = (dayMs(date) - dayMs(localDay(now))) / DAY
  if (gap < -10 || gap > 400) return null
  const what = clean(r.what, 40)
  if (!what) return null
  const due: Due = { kind, what, date }
  if (kind === 'pay') {
    const amount = typeof r.amount === 'string' ? r.amount.replace(/\s+/g, ' ').trim() : ''
    if (amount && amount.length <= 24 && AMOUNT.test(amount)) due.amount = amount
    if (r.auto === true) due.auto = true
  } else {
    if (typeof r.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)) due.time = r.time
    const place = clean(r.place, 60)
    if (place) due.place = place
  }
  return due
}

/** When it is: an appointment's start, or (pay, or no time) local midnight of the day. */
export function dueAt(d: Pick<Due, 'date' | 'time'>): number {
  const [y, m, dd] = d.date.split('-').map(Number)
  const [h, mi] = d.time ? d.time.split(':').map(Number) : [0, 0]
  return zonedToUtc(y, m - 1, dd, h, mi, 0, TZ)
}

/** Whole local days from today to the date (0 = today, negative = already passed). */
export const daysLeft = (date: string, now = Date.now()) => Math.round((dayMs(date) - dayMs(localDay(now))) / DAY)

export function leftText(n: number): string {
  if (n < 0) return `过了 ${-n} 天`
  if (n === 0) return '今天'
  if (n === 1) return '明天'
  if (n === 2) return '后天'
  return `还有 ${n} 天`
}

const WD = ['日', '一', '二', '三', '四', '五', '六']
export function dateText(date: string): string {
  const [, m, d] = date.split('-').map(Number)
  return `${m}月${d}日 周${WD[new Date(dayMs(date)).getUTCDay()]}`
}

// ── storing ──

const parseRow = (detail: string | null): Due | null => {
  try {
    const j = JSON.parse(detail ?? '{}')
    return j && !j.none && (j.kind === 'pay' || j.kind === 'appt') && typeof j.date === 'string' && typeof j.what === 'string' ? (j as Due) : null
  } catch {
    return null
  }
}

/**
 * 蜜柚 hands one mail to 栗子 (or notes that it has nothing due: due = null). Called after Muse read it; a mail
 * read again (relabelled) updates its row and keeps an earlier reminder, unless the date changed.
 */
export async function handToLizi(userId: string, mailId: string, due: Due | null): Promise<void> {
  const prev = await db.agentAction.findFirst({ where: { ...mine(userId), agent: MONEY_AGENT, action: DUE_ACTION, target: mailId }, select: { id: true, detail: true } })
  const old = prev ? parseRow(prev.detail) : null
  const next = due ? { ...due, ...(old?.remindedAt && old.date === due.date && old.time === due.time ? { remindedAt: old.remindedAt } : {}) } : { none: true }
  const detail = JSON.stringify(next)
  if (prev) {
    if (prev.detail !== detail) await db.agentAction.update({ where: { id: prev.id }, data: { detail } })
  } else {
    await db.agentAction.create({ data: { userId, agent: MONEY_AGENT, action: DUE_ACTION, target: mailId, detail } })
  }
  if (due && !old) {
    // no amount in the event: it is the office's feed, not the notebook
    const what = due.kind === 'pay' ? `${due.what}，${dateText(due.date)}到期` : `${due.what}，${dateText(due.date)}${due.time ? ` ${due.time}` : ''}`
    await logActivity('mail', 'handoff', `把${due.kind === 'pay' ? '一笔要交的钱' : '一个预约'}交给栗子：${what}`, { to: 'money', userId })
  }
}

/** Mail ids among these that 栗子 has already looked at (so catch-up does not ask twice). */
export async function seenMail(userId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const rows = await db.agentAction.findMany({ where: { ...mine(userId), agent: MONEY_AGENT, action: DUE_ACTION, target: { in: ids } }, select: { target: true } })
  return new Set(rows.map((r) => r.target ?? ''))
}

/**
 * Everything in the notebook from `fromDay` to `toDay` (local dates, inclusive), soonest first. A bill whose mail is
 * 已处理 (or gone to the trash) is done; an appointment is done once its time has passed.
 */
export async function notes(userId: string, fromDay: string, toDay: string, now = Date.now()): Promise<Note[]> {
  const rows = await db.agentAction.findMany({
    where: { ...mine(userId), agent: MONEY_AGENT, action: DUE_ACTION },
    orderBy: { createdAt: 'desc' },
    take: 400,
    select: { id: true, target: true, detail: true, createdAt: true },
  })
  const picked: Array<Due & { mailId: string }> = []
  const seen = new Set<string>()
  for (const r of rows) {
    const d = parseRow(r.detail)
    if (!d || !r.target || d.date < fromDay || d.date > toDay) continue
    // the same bill in two mails (a statement and a reminder): keep the newest
    const key = `${d.kind}|${d.what}|${d.date}`
    if (seen.has(key)) continue
    seen.add(key)
    picked.push({ ...d, mailId: r.target })
  }
  if (!picked.length) return []
  const mails = await db.mailMessage.findMany({
    where: { id: { in: picked.map((p) => p.mailId) }, account: { userId } },
    select: { id: true, labels: true, trashedAt: true },
  })
  const state = new Map(mails.map((m) => [m.id, m]))
  return picked
    .filter((p) => state.has(p.mailId)) // a mail that is no longer theirs (or deleted) drops out
    .map((p) => {
      const m = state.get(p.mailId)!
      const at = dueAt(p)
      const done = p.kind === 'pay' ? m.labels.includes('已处理') || !!m.trashedAt : (p.time ? at : at + DAY) <= now
      return { ...p, at, done }
    })
    .sort((a, b) => a.at - b.at)
}

/** One line under the title: when, how much, how. */
export function noteSub(n: Due, now = Date.now()): string {
  const left = daysLeft(n.date, now)
  if (n.kind === 'pay') return [dateText(n.date), leftText(left), n.amount, n.auto ? '会自动扣款' : ''].filter(Boolean).join(' · ')
  return [dateText(n.date) + (n.time ? ` ${n.time}` : ''), leftText(left), n.place].filter(Boolean).join(' · ')
}

/** Pay items that need Jason now: not paid and due within PAY_REMIND_DAYS (or up to two weeks overdue). */
export const isUrgent = (n: Note, now = Date.now()) => n.kind === 'pay' && !n.done && !n.auto && daysLeft(n.date, now) <= PAY_REMIND_DAYS && daysLeft(n.date, now) >= -14

/**
 * Which notes 栗子 should push now, and marks them reminded (once each). A bill: from PAY_REMIND_DAYS days before
 * (1 day before when it is charged automatically). An appointment: within the next 24 hours (all-day: the day
 * before). Nothing already past.
 */
export async function dueReminders(userId: string, now = Date.now()): Promise<Note[]> {
  const today = localDay(now)
  const list = await notes(userId, today, localDay(now + 8 * DAY), now)
  const out: Note[] = []
  for (const n of list) {
    if (n.done || n.remindedAt) continue
    const left = daysLeft(n.date, now)
    const go = n.kind === 'pay' ? left <= (n.auto ? 1 : PAY_REMIND_DAYS) : n.time ? n.at - now <= DAY && n.at > now : left <= 1
    if (!go) continue
    const row = await db.agentAction.findFirst({ where: { ...mine(userId), agent: MONEY_AGENT, action: DUE_ACTION, target: n.mailId }, select: { id: true, detail: true } })
    const d = row ? parseRow(row.detail) : null
    if (!row || !d || d.remindedAt) continue
    // remember first: a push that fails is better than the same push every 15 minutes
    await db.agentAction.update({ where: { id: row.id }, data: { detail: JSON.stringify({ ...d, remindedAt: new Date(now).toISOString() }) } })
    out.push(n)
  }
  return out
}
