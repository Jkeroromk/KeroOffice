import { db } from '@/lib/db'
import { BRIEF_ACTION, BRIEF_HOUR } from '@/lib/brief'
import { KIND_NAME, SCHOOL_TZ, canvasConfigured, canvasDue } from '@/lib/school/canvas'
import { isOwner } from '@/lib/mail/owner'
import { listTasks } from '@/lib/live/tasks'
import { TEAMS, type TeamId } from '@/lib/live/teams'
import { publicHttpUrl, safeRequest } from '@/lib/net/safe-fetch'
import { parseIcs, zonedToUtc, type IcsEvent } from '@/lib/live/ics'
import { at as classAt, meetingsBetween } from '@/lib/school/classes'
import { notes as liziNotes } from '@/lib/money/notebook'

/**
 * The 日程 tab in 任务: one week, day by day, from what Kero Office already knows. Read-only; nothing here
 * changes a calendar, a task or Canvas.
 *
 *  · 会议 / 面试 / 通话 — the owner's calendars, read from their private iCal (ICS) addresses in CALENDAR_ICS_URLS
 *    (comma or newline separated; Google Calendar → 设置 → 「iCal 格式的私密地址」). Each address is a secret:
 *    env only, fetched on the server, never sent to the browser. Cached 10 minutes.
 *  · DDL — Canvas items due that day (owner only, as everywhere else).
 *  · 早报 — the morning brief: the real one for past days, the planned time (BRIEF_HOUR) for days ahead.
 *  · 任务 — the user's own tasks, on the day they were handed out.
 *  · 课 — the user's class schedule (lib/school/classes.ts), with that day's changes; a canceled one stays, faded.
 *  · 缴费 / 预约 — what 蜜柚 handed to 栗子 (lib/money/notebook.ts): a bill on its due date, an appointment at its time.
 *
 * Feed text is untrusted: titles and places are only shown, never followed or acted on.
 */

export type CalKind = 'meeting' | 'interview' | 'call' | 'ddl' | 'brief' | 'task' | 'class' | 'bill' | 'appt'

export type CalEvent = {
  id: string
  kind: CalKind
  team: TeamId
  title: string
  /** short second line: place, course, who */
  sub?: string
  start: string // ISO
  end?: string // ISO
  allDay?: boolean
  done?: boolean
  /** a planned item that has not happened yet (e.g. tomorrow's brief) */
  planned?: boolean
  href?: string
  /** a class meeting: what the 日程 tab needs to change just this one */
  cls?: { classId: string | null; changeId: string | null; date: string; status: 'normal' | 'moved' | 'canceled' | 'extra'; start: string; end: string; location: string | null }
}

export type CalDay = { date: string; events: CalEvent[] }

export type CalWeek = {
  tz: string
  today: string
  from: string
  days: CalDay[]
  /** which sources are switched on, so the tab can say where meetings would come from (classes: the user has a 课表) */
  sources: { calendar: boolean; canvas: boolean; brief: boolean; classes: boolean }
  /** a calendar that could not be read (the address itself is never returned) */
  problems?: string[]
}

const TZ = SCHOOL_TZ
const DAY = 86_400_000
const CACHE_MS = 10 * 60_000
const MAX_FEEDS = 5

const dateKey = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))

/** 00:00 of a local date (YYYY-MM-DD), as UTC ms. */
const dayStart = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  return zonedToUtc(y, m - 1, d, 0, 0, 0, TZ)
}

const addDays = (key: string, n: number) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** Monday of the week that holds `key`. */
export function weekStart(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday
  return addDays(key, -((wd + 6) % 7))
}

export const isDateKey = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))

// ── calendars (ICS) ──

export function calendarFeeds(): URL[] {
  return (process.env.CALENDAR_ICS_URLS ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim().replace(/^webcal:/i, 'https:'))
    .filter(Boolean)
    .slice(0, MAX_FEEDS)
    .map((s) => publicHttpUrl(s, ['https:']))
    .filter((u): u is URL => !!u)
}

const feedCache = new Map<string, { at: number; text: string }>()

async function feedText(url: URL): Promise<string> {
  const key = url.toString()
  const hit = feedCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.text
  const res = await safeRequest(url, {
    headers: { accept: 'text/calendar, */*;q=0.5', 'user-agent': 'KeroOffice-Calendar' },
    timeoutMs: 10_000,
    maxBytes: 5_000_000,
    accept: (status) => status === 200,
  })
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
  const text = res.body.toString('utf8')
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('not a calendar')
  feedCache.set(key, { at: Date.now(), text })
  return text
}

const INTERVIEW = /面试|interview|招聘|recruit|hiring|screen(ing)?\b|onsite|hr\b/i
const CALL = /电话|通话|\bcall\b|phone|zoom|teams|meet\.google|视频/i

function kindOf(e: IcsEvent): CalKind {
  if (INTERVIEW.test(e.title)) return 'interview'
  if (CALL.test(e.title) || CALL.test(e.location)) return 'call'
  return 'meeting'
}

async function meetings(from: number, to: number): Promise<{ events: CalEvent[]; problems: string[] }> {
  const feeds = calendarFeeds()
  const events: CalEvent[] = []
  const problems: string[] = []
  await Promise.all(
    feeds.map(async (url, i) => {
      try {
        for (const e of parseIcs(await feedText(url), from, to, TZ)) {
          const kind = kindOf(e)
          events.push({
            id: `ics:${i}:${e.uid}:${e.start}`,
            kind,
            team: kind === 'interview' ? 'biz' : 'boss',
            title: e.title.slice(0, 160) || '（没有标题）',
            ...(e.location ? { sub: e.location.slice(0, 120) } : {}),
            start: new Date(e.start).toISOString(),
            end: new Date(e.end).toISOString(),
            ...(e.allDay ? { allDay: true } : {}),
            ...((e.allDay ? new Date(e.end - 1).toISOString().slice(0, 10) < dateKey(Date.now()) : e.end < Date.now()) ? { done: true } : {}),
          })
        }
      } catch (err) {
        problems.push(`第 ${i + 1} 个日历读不到（${String((err as Error)?.message ?? err).slice(0, 60)}）`)
      }
    }),
  )
  return { events, problems }
}

// ── the week ──

export async function calendarWeek(userId: string, fromKey?: string): Promise<CalWeek> {
  const now = Date.now()
  const today = dateKey(now)
  const from = weekStart(isDateKey(fromKey) ? fromKey : today)
  const keys = Array.from({ length: 7 }, (_, i) => addDays(from, i))
  const start = dayStart(keys[0])
  const end = dayStart(addDays(keys[6], 1))
  const owner = isOwner(userId)
  const feeds = owner && calendarFeeds().length > 0
  const canvasOn = owner && canvasConfigured()

  const [cal, canvas, briefs, tasks, classes, hasClasses, book] = await Promise.all([
    feeds ? meetings(start, end) : Promise.resolve({ events: [], problems: [] as string[] }),
    canvasOn && end > now - 2 * DAY ? canvasDue(14) : Promise.resolve(null),
    owner ? db.agentAction.findMany({ where: { agent: 'brief', action: BRIEF_ACTION, target: { in: keys } }, select: { target: true, createdAt: true } }) : Promise.resolve([]),
    listTasks(userId, undefined, 200),
    meetingsBetween(userId, keys[0], keys[6]),
    db.schoolClass.count({ where: { userId } }),
    liziNotes(userId, keys[0], keys[6], now).catch(() => []),
  ])

  const events: CalEvent[] = [...cal.events]

  for (const m of classes) {
    const s = classAt(m.date, m.start, TZ)
    const e = classAt(m.date, m.end, TZ)
    events.push({
      id: `class:${m.key}`,
      kind: 'class',
      team: 'school',
      title: m.title,
      sub: [m.status === 'canceled' ? '这次停课' : m.status === 'moved' ? '这次改了' : m.status === 'extra' ? '加课' : '', m.location ?? ''].filter(Boolean).join(' · ') || undefined,
      start: new Date(s).toISOString(),
      end: new Date(e).toISOString(),
      ...(m.status === 'canceled' || e < now ? { done: true } : {}),
      cls: { classId: m.classId, changeId: m.changeId, date: m.date, status: m.status, start: m.start, end: m.end, location: m.location },
    })
  }

  for (const n of book) {
    const timed = n.kind === 'appt' && !!n.time
    events.push({
      id: `lizi:${n.mailId}`,
      kind: n.kind === 'pay' ? 'bill' : 'appt',
      team: 'money',
      title: n.what,
      ...((n.kind === 'pay' ? [n.amount, n.auto ? '会自动扣款' : ''] : [n.place]).filter(Boolean).length
        ? { sub: (n.kind === 'pay' ? [n.amount, n.auto ? '会自动扣款' : ''] : [n.place]).filter(Boolean).join(' · ') }
        : {}),
      // all-day items are calendar dates at UTC midnight, like lib/live/ics.ts
      start: timed ? new Date(n.at).toISOString() : `${n.date}T00:00:00.000Z`,
      ...(timed ? { end: new Date(n.at + 3600_000).toISOString() } : { allDay: true, end: new Date(Date.parse(`${n.date}T00:00:00.000Z`) + DAY).toISOString() }),
      ...(n.done ? { done: true } : {}),
      href: `/mail?m=${n.mailId}`,
    })
  }

  if (canvas?.ok) {
    for (const d of canvas.items) {
      const t = Date.parse(d.dueAt)
      if (t < start || t >= end) continue
      events.push({
        id: `ddl:${d.id}`,
        kind: 'ddl',
        team: 'school',
        title: d.title,
        sub: [d.course, KIND_NAME[d.kind]].filter(Boolean).join(' · '),
        start: d.dueAt,
        ...(d.submitted ? { done: true } : {}),
        ...(d.url ? { href: d.url } : {}),
      })
    }
  }

  if (owner) {
    const seen = new Map(briefs.map((b) => [b.target, b.createdAt]))
    for (const k of keys) {
      const at = seen.get(k)
      if (at) events.push({ id: `brief:${k}`, kind: 'brief', team: 'boss', title: '早报', sub: '小橘 · 会议室里看', start: at.toISOString(), done: true })
      else if (k >= today) {
        const [y, m, d] = k.split('-').map(Number)
        const t = zonedToUtc(y, m - 1, d, BRIEF_HOUR, 0, 0, TZ)
        if (t > now - 30 * 60_000) events.push({ id: `brief:${k}`, kind: 'brief', team: 'boss', title: '早报', sub: '小橘 · 会议室里看', start: new Date(t).toISOString(), planned: true })
      }
    }
  }

  for (const t of tasks) {
    const at = Date.parse(t.at)
    if (at < start || at >= end) continue
    events.push({
      id: `task:${t.id}`,
      kind: 'task',
      team: t.team,
      title: t.text.slice(0, 120),
      sub: (({ char, name }) => `${char} · ${name}`)(TEAMS.find((x) => x.id === t.team) ?? { char: '', name: '' }),
      start: t.at,
      ...(t.status === 'done' ? { done: true } : {}),
    })
  }

  const days: CalDay[] = keys.map((date) => ({ date, events: [] }))
  for (const e of events) {
    const t = Date.parse(e.start)
    if (e.allDay) {
      // all-day events are calendar dates (kept at UTC midnight by lib/live/ics.ts): on every date they cover
      const first = new Date(t).toISOString().slice(0, 10)
      const last = new Date(Math.max(t, Date.parse(e.end ?? e.start) - 1)).toISOString().slice(0, 10)
      for (const d of days) if (d.date >= first && d.date <= last) d.events.push(e)
      continue
    }
    const day = days.find((d) => d.date === dateKey(t))
    if (day) day.events.push(e)
  }
  for (const d of days) d.events.sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1))

  return {
    tz: TZ,
    today,
    from,
    days,
    sources: { calendar: feeds, canvas: canvasOn, brief: owner, classes: hasClasses > 0 || classes.length > 0 },
    ...(cal.problems.length ? { problems: cal.problems } : {}),
  }
}
