import { db } from '@/lib/db'
import { zonedToUtc } from '@/lib/live/ics'
import { SCHOOL_TZ } from '@/lib/school/canvas'

/**
 * 课表: the classes a user goes to, kept in Kero Office (Jason 12-08: 不用日历，放 Kero Office). 墨白 shows them in
 * the 日程 tab; 豆豆 (Luna, the owner's Home Assistant) reads them as a calendar feed (/api/home/classes.ics) for the
 * morning briefing and the wake-up before the first class.
 *
 *  · SchoolClass — meets every week on some weekdays at a fixed time, within the term (from … until).
 *  · ClassChange — one day differs: "cancel" (停这一次), "move" (改这一次: time and/or room), "extra" (加一节).
 *
 * Times are wall-clock "HH:MM" in SCHOOL_TZ; dates are "YYYY-MM-DD". Every read and write is scoped to the user.
 * The pure part (validation, expandClasses, classesIcs) has no database and is unit-tested (tests/classes.test.ts).
 */

export type ClassDef = {
  id: string
  title: string
  location: string | null
  weekdays: number[]
  start: string
  end: string
  from: string | null
  until: string | null
}

export type ChangeKind = 'cancel' | 'move' | 'extra'

export type ClassChangeDef = {
  id: string
  classId: string | null
  date: string
  kind: ChangeKind
  title: string | null
  location: string | null
  start: string | null
  end: string | null
}

/** One meeting of a class on one date. */
export type ClassMeeting = {
  /** stable per class and date: "<classId>@<date>" or "extra:<changeId>" */
  key: string
  classId: string | null
  changeId: string | null
  date: string
  title: string
  location: string | null
  start: string
  end: string
  status: 'normal' | 'moved' | 'canceled' | 'extra'
}

export const TZ = SCHOOL_TZ
const MAX_CLASSES = 40
const MAX_SPAN_DAYS = 400

// ── validation ──

export const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
export const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export type ClassInput = Omit<ClassDef, 'id'>

/** A class from a request body, or an error to show (Chinese, short). */
export function parseClass(b: any): ClassInput | { error: string } {
  const title = text(b?.title, 80)
  if (!title) return { error: '课名不能空着' }
  const weekdays = Array.isArray(b?.weekdays) ? [...new Set(b.weekdays.filter((d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6) as number[])].sort() : []
  if (!weekdays.length) return { error: '选一下每周哪几天上' }
  if (!isTime(b?.start) || !isTime(b?.end)) return { error: '时间要写成 09:30 这样' }
  if (b.end <= b.start) return { error: '下课要比上课晚' }
  const from = b?.from ? (isDate(b.from) ? b.from : null) : null
  const until = b?.until ? (isDate(b.until) ? b.until : null) : null
  if ((b?.from && !from) || (b?.until && !until)) return { error: '学期日期要写成 2027-01-20 这样' }
  if (from && until && until < from) return { error: '学期结束要比开始晚' }
  return { title, location: text(b?.location, 80) || null, weekdays, start: b.start, end: b.end, from, until }
}

export type ChangeInput = Omit<ClassChangeDef, 'id'>

/** A one-day change from a request body, or an error. */
export function parseChange(b: any): ChangeInput | { error: string } {
  const kind = b?.kind
  if (kind !== 'cancel' && kind !== 'move' && kind !== 'extra') return { error: '不认识的改动' }
  if (!isDate(b?.date)) return { error: '日期要写成 2027-01-20 这样' }
  const classId = kind === 'extra' ? null : text(b?.classId, 40)
  if (kind !== 'extra' && !classId) return { error: '是哪一门课？' }
  if (kind === 'cancel') return { classId, date: b.date, kind, title: null, location: null, start: null, end: null }
  const start = b?.start ? (isTime(b.start) ? b.start : undefined) : null
  const end = b?.end ? (isTime(b.end) ? b.end : undefined) : null
  if (start === undefined || end === undefined) return { error: '时间要写成 09:30 这样' }
  const title = text(b?.title, 80) || null
  const location = text(b?.location, 80) || null
  if (kind === 'extra') {
    if (!title) return { error: '课名不能空着' }
    if (!start || !end) return { error: '加的课要有上下课时间' }
  }
  if (start && end && end <= start) return { error: '下课要比上课晚' }
  if (kind === 'move' && !start && !end && !location) return { error: '这一次改成什么？' }
  return { classId, date: b.date, kind, title, location, start, end }
}

// ── dates ──

export const addDays = (key: string, n: number) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
export const weekdayOf = (key: string) => new Date(`${key}T00:00:00Z`).getUTCDay()
export const todayKey = (now = Date.now(), tz = TZ) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))

/** UTC ms of a local date and HH:MM in `tz`. */
export function at(date: string, hm: string, tz = TZ): number {
  const [y, m, d] = date.split('-').map(Number)
  const [h, mi] = hm.split(':').map(Number)
  return zonedToUtc(y, m - 1, d, h, mi, 0, tz)
}

// ── the schedule, day by day (pure) ──

/** Every meeting from `fromKey` to `toKey` (both included), by date then time. Canceled ones are kept, marked. */
export function expandClasses(classes: ClassDef[], changes: ClassChangeDef[], fromKey: string, toKey: string): ClassMeeting[] {
  const out: ClassMeeting[] = []
  if (toKey < fromKey) return out
  const byDay = new Map<string, ClassChangeDef>()
  for (const c of changes) if (c.classId && c.kind !== 'extra') byDay.set(`${c.classId}@${c.date}`, c)
  let key = fromKey
  for (let i = 0; i <= MAX_SPAN_DAYS && key <= toKey; i++, key = addDays(key, 1)) {
    const wd = weekdayOf(key)
    for (const k of classes) {
      if (!k.weekdays.includes(wd)) continue
      if (k.from && key < k.from) continue
      if (k.until && key > k.until) continue
      const ch = byDay.get(`${k.id}@${key}`)
      const base = { key: `${k.id}@${key}`, classId: k.id, changeId: ch?.id ?? null, date: key, title: k.title }
      if (ch?.kind === 'cancel') out.push({ ...base, location: k.location, start: k.start, end: k.end, status: 'canceled' })
      else if (ch?.kind === 'move') {
        const start = ch.start ?? k.start
        const end = ch.end ?? (ch.start && ch.start >= k.end ? ch.start : k.end)
        out.push({ ...base, location: ch.location ?? k.location, start, end: end > start ? end : start, status: 'moved' })
      } else out.push({ ...base, location: k.location, start: k.start, end: k.end, status: 'normal' })
    }
  }
  for (const c of changes) {
    if (c.kind !== 'extra' || c.date < fromKey || c.date > toKey || !c.start || !c.end) continue
    out.push({ key: `extra:${c.id}`, classId: null, changeId: c.id, date: c.date, title: c.title ?? '加课', location: c.location, start: c.start, end: c.end, status: 'extra' })
  }
  return out.sort((a, b) => (a.date === b.date ? a.start.localeCompare(b.start) : a.date.localeCompare(b.date)))
}

// ── the calendar feed (pure) ──

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
const icsTime = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/** Folds a content line at 75 octets (RFC 5545 3.1), never inside a UTF-8 character. */
function fold(line: string): string {
  const parts: string[] = []
  let cur = ''
  let bytes = 0
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8')
    if (bytes + n > (parts.length ? 74 : 75)) {
      parts.push(cur)
      cur = ''
      bytes = 0
    }
    cur += ch
    bytes += n
  }
  parts.push(cur)
  return parts.join('\r\n ')
}

/** An iCalendar file of the meetings (canceled ones left out), times in UTC so any reader gets them right. */
export function classesIcs(meetings: ClassMeeting[], opts: { tz?: string; now?: number; name?: string } = {}): string {
  const tz = opts.tz ?? TZ
  const stamp = icsTime(opts.now ?? Date.now())
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kero Office//Classes//ZH', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText(opts.name ?? '课表')}`, `X-WR-TIMEZONE:${tz}`]
  for (const m of meetings) {
    if (m.status === 'canceled') continue
    lines.push(
      'BEGIN:VEVENT',
      `UID:${m.key.replace(/[^A-Za-z0-9@:_-]/g, '')}@kerooffice`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsTime(at(m.date, m.start, tz))}`,
      `DTEND:${icsTime(at(m.date, m.end, tz))}`,
      `SUMMARY:${icsText(m.title)}`,
      ...(m.location ? [`LOCATION:${icsText(m.location)}`] : []),
      ...(m.status === 'moved' ? ['DESCRIPTION:这一次改了时间或教室'] : m.status === 'extra' ? ['DESCRIPTION:临时加的课'] : []),
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

// ── database (scoped to the user) ──

const classView = (r: any): ClassDef => ({ id: r.id, title: r.title, location: r.location, weekdays: r.weekdays, start: r.start, end: r.end, from: r.from, until: r.until })
const changeView = (r: any): ClassChangeDef => ({ id: r.id, classId: r.classId, date: r.date, kind: r.kind, title: r.title, location: r.location, start: r.start, end: r.end })

export async function listClasses(userId: string): Promise<ClassDef[]> {
  if (!userId) throw new Error('classes: no user')
  const rows = await db.schoolClass.findMany({ where: { userId }, orderBy: [{ start: 'asc' }, { createdAt: 'asc' }] })
  return rows.map(classView)
}

export async function listChanges(userId: string, fromKey: string, toKey: string): Promise<ClassChangeDef[]> {
  if (!userId) throw new Error('classes: no user')
  const rows = await db.classChange.findMany({ where: { userId, date: { gte: fromKey, lte: toKey } }, orderBy: { date: 'asc' } })
  return rows.map(changeView)
}

export async function createClass(userId: string, input: ClassInput): Promise<ClassDef | { error: string }> {
  if (!userId) throw new Error('classes: no user')
  if ((await db.schoolClass.count({ where: { userId } })) >= MAX_CLASSES) return { error: `最多 ${MAX_CLASSES} 门课` }
  return classView(await db.schoolClass.create({ data: { userId, ...input } }))
}

export async function updateClass(userId: string, id: string, input: ClassInput): Promise<ClassDef | null> {
  const out = await db.schoolClass.updateMany({ where: { id, userId }, data: input })
  if (out.count !== 1) return null
  const row = await db.schoolClass.findFirst({ where: { id, userId } })
  return row ? classView(row) : null
}

/** Deletes one of the user's classes and its one-day changes. */
export async function deleteClass(userId: string, id: string): Promise<boolean> {
  const out = await db.schoolClass.deleteMany({ where: { id, userId } })
  if (out.count !== 1) return false
  await db.classChange.deleteMany({ where: { userId, classId: id } })
  return true
}

/** Saves a one-day change. A class has at most one change per date: a new one replaces the old. */
export async function saveChange(userId: string, input: ChangeInput): Promise<ClassChangeDef | { error: string }> {
  if (!userId) throw new Error('classes: no user')
  if (input.classId) {
    const own = await db.schoolClass.findFirst({ where: { id: input.classId, userId }, select: { id: true } })
    if (!own) return { error: '没有这门课' }
    await db.classChange.deleteMany({ where: { userId, classId: input.classId, date: input.date } })
  } else if ((await db.classChange.count({ where: { userId, kind: 'extra', date: input.date } })) >= 10) {
    return { error: '这一天加的课太多了' }
  }
  return changeView(await db.classChange.create({ data: { userId, ...input } }))
}

/** Undoes a one-day change (恢复原样 / 删掉加的课). */
export async function deleteChange(userId: string, id: string): Promise<boolean> {
  const out = await db.classChange.deleteMany({ where: { id, userId } })
  return out.count === 1
}

/** The user's meetings between two dates (both included). */
export async function meetingsBetween(userId: string, fromKey: string, toKey: string): Promise<ClassMeeting[]> {
  const [classes, changes] = await Promise.all([listClasses(userId), listChanges(userId, fromKey, toKey)])
  return classes.length || changes.length ? expandClasses(classes, changes, fromKey, toKey) : []
}
