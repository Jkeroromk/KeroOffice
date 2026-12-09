import { isOwner } from '@/lib/owner'
import { KIND_NAME, canvasConfigured, canvasDue, dueLabel, dueViews, leftLabel, type Due } from '@/lib/school/canvas'
import { addDays, at, meetingsBetween, todayKey, type ClassMeeting } from '@/lib/school/classes'

/**
 * What 豆豆 (Luna in Kero Office) gets from 墨白 for the user's Home Assistant (/api/home/school): today's and
 * tomorrow's classes from the 课表 (changes applied, canceled ones said as such) and what is due on Canvas in the next
 * 7 days (owner only: Canvas is set up on this server for the owner). `speech` is one Mandarin paragraph Luna can read
 * or rephrase; the lists are there for her to answer follow-ups ("CS 几点下课").
 */
/** start / end: HH:MM in the school's time zone; startsAt / endsAt: the same moments as ISO (UTC), for HA templates */
export type SchoolClass = { date: string; title: string; start: string; end: string; startsAt: string; endsAt: string; location: string | null; status: ClassMeeting['status'] }
export type SchoolDue = { title: string; course: string; kind: string; due: string; left: string; overdue: boolean }
export type HomeSchool = {
  today: SchoolClass[]
  tomorrow: SchoolClass[]
  /** the next class that has not ended yet, today or tomorrow (canceled ones skipped); null when none */
  next: SchoolClass | null
  /** first class that is not canceled, ISO; null when that day has none */
  todayFirst: string | null
  tomorrowFirst: string | null
  due: SchoolDue[]
  canvas: 'ok' | 'off' | string
  speech: string
}

const iso = (date: string, hm: string) => new Date(at(date, hm)).toISOString()
const cls = (m: ClassMeeting): SchoolClass => ({ date: m.date, title: m.title, start: m.start, end: m.end, startsAt: iso(m.date, m.start), endsAt: iso(m.date, m.end), location: m.location, status: m.status })

function sayDay(label: string, list: SchoolClass[]): string {
  const on = list.filter((c) => c.status !== 'canceled')
  const off = list.filter((c) => c.status === 'canceled')
  const parts = on.map((c) => `${c.start} ${c.title}${c.location ? `（${c.location}）` : ''}${c.status === 'moved' ? '，调过课' : c.status === 'extra' ? '，补课' : ''}`)
  let s = on.length ? `${label}有 ${on.length} 节课：${parts.join('；')}` : `${label}没有课`
  if (off.length) s += `，${off.map((c) => c.title).join('、')}停课`
  return `${s}。`
}

export async function homeSchool(userId: string, now = Date.now()): Promise<HomeSchool> {
  const today = todayKey(now)
  const tomorrow = addDays(today, 1)
  const meetings = await meetingsBetween(userId, today, tomorrow)
  const byStart = (a: SchoolClass, b: SchoolClass) => a.start.localeCompare(b.start)
  const t0 = meetings.filter((m) => m.date === today).map(cls).sort(byStart)
  const t1 = meetings.filter((m) => m.date === tomorrow).map(cls).sort(byStart)

  let due: SchoolDue[] = []
  let canvas: HomeSchool['canvas'] = 'off'
  if (isOwner(userId) && canvasConfigured()) {
    const list = await canvasDue(7)
    if (list.ok) {
      canvas = 'ok'
      const v = dueViews(list.items, now)
      const toDue = (d: Due, overdue: boolean): SchoolDue => ({ title: d.title, course: d.course, kind: KIND_NAME[d.kind], due: dueLabel(d.dueAt, now), left: leftLabel(d.dueAt, now), overdue })
      due = [...v.overdue.map((d) => toDue(d, true)), ...v.urgent.map((d) => toDue(d, false)), ...v.week.map((d) => toDue(d, false))]
    } else canvas = list.error
  }

  const parts = [t0.length ? sayDay('今天', t0) : '今天没有课。', sayDay('明天', t1)]
  if (canvas === 'ok') {
    const late = due.filter((d) => d.overdue)
    const open = due.filter((d) => !d.overdue)
    if (late.length) parts.push(`有 ${late.length} 个已经过期没交：${late.slice(0, 3).map((d) => `${d.course ? `${d.course}的` : ''}${d.title}`).join('、')}。`)
    parts.push(
      open.length
        ? `这周还要交 ${open.length} 个：${open.slice(0, 4).map((d) => `${d.title}，${d.due}`).join('；')}${open.length > 4 ? ' 等' : ''}。`
        : '这周 Canvas 上没有要交的。',
    )
  } else if (canvas !== 'off') parts.push(`Canvas 这会儿读不到（${canvas}）。`)
  const live = (l: SchoolClass[]) => l.filter((c) => c.status !== 'canceled')
  const next = [...live(t0), ...live(t1)].find((c) => Date.parse(c.endsAt) > now) ?? null
  return { today: t0, tomorrow: t1, next, todayFirst: live(t0)[0]?.startsAt ?? null, tomorrowFirst: live(t1)[0]?.startsAt ?? null, due, canvas, speech: parts.join('') }
}
