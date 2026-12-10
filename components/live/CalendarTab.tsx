'use client'

// 日程: the 任务 panel's calendar tab (Jason 12-07: one place, not a new entry). A week strip on top — a small honey
// dot under a day that has something — and that day's list below, by time. Meetings, interviews and calls come
// from the owner's calendars (lib/live/calendar.ts), next to Canvas DDLs, the morning brief, the animals' tasks and
// 栗子's bills and appointments (缴费 / 预约, handed over by 蜜柚).
// Calm like the rest of 任务: done things fade, deadlines are pale honey (never red), and a busy day of finished
// tasks folds into one line. Classes (课, 墨白) come from the 课表 kept here (ClassesSheet.tsx): tap one to change
// just that day; the 课表 button edits the weekly schedule and connects it to Luna at home.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { TEAMS, type TeamId } from '@/lib/live/teams'
import type { CalEvent, CalKind, CalWeek } from '@/lib/live/calendar'
import { Face } from './TeamRail'
import { ClassOnce, ClassesSheet } from './ClassesSheet'
import { getLang, t, tx } from '@/lib/live/i18n'

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六']
const CHIP: Partial<Record<CalKind, string>> = { meeting: '会议', interview: '面试', call: '通话', ddl: '截止', class: '课', bill: '缴费', appt: '预约' }
const DONE_TASKS_SHOWN = 2
const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const wdName = (wd: number) => (getLang() === 'en' ? WEEKDAY_EN[wd] : WEEKDAY[wd])

const teamOf = (id: TeamId) => TEAMS.find((t) => t.id === id) ?? TEAMS[0]

const addDays = (key: string, n: number) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
const parts = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  return { y, m, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
}

function clock(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
  } catch {
    return iso.slice(11, 16)
  }
}

function EventRow({ e, tz, onOpen }: { e: CalEvent; tz: string; onOpen?: () => void }) {
  const team = teamOf(e.team)
  const frame = e.done ? 'done' : e.kind === 'ddl' || e.kind === 'interview' || e.kind === 'bill' ? 'waiting' : e.planned ? 'sleeping' : 'idle'
  const body = (
    <>
      <span className="lv-cal-t">{e.allDay ? t('全天') : clock(e.start, tz)}</span>
      <Face animal={team.animal} frame={frame} size={32} />
      <span className="lv-cal-tx">
        <b>{tx(e.title)}</b>
        {e.sub && <span>{tx(e.sub)}</span>}
      </span>
      {CHIP[e.kind] && !e.done && <span className="lv-cal-chip">{t(CHIP[e.kind]!)}</span>}
    </>
  )
  const cls = `lv-cal-ev${e.done ? ' done' : ''}${e.kind === 'ddl' || e.kind === 'bill' ? ' ddl' : ''}${e.kind === 'class' ? ' class' : ''}${e.planned ? ' planned' : ''}`
  return (
    <li className={cls} style={{ ['--accent' as string]: team.colors.accent }}>
      {onOpen ? (
        <button onClick={onOpen} title={e.title}>
          {body}
        </button>
      ) : (
        <div title={e.title}>{body}</div>
      )}
    </li>
  )
}

export function CalendarTab({ onOpenTeam, onOpenHref }: { onOpenTeam: (id: TeamId) => void; onOpenHref: (href: string) => void }) {
  const [from, setFrom] = useState<string | null>(null)
  const [week, setWeek] = useState<CalWeek | null>(null)
  const [err, setErr] = useState(false)
  const [day, setDay] = useState<string | null>(null)
  const [unfold, setUnfold] = useState(false)
  const [sheet, setSheet] = useState<'classes' | CalEvent | null>(null)

  const load = useCallback(async (f: string | null) => {
    try {
      const r = await fetch(`/api/live/calendar${f ? `?from=${f}` : ''}`, { cache: 'no-store' })
      if (!r.ok) throw new Error(String(r.status))
      const j = (await r.json()) as CalWeek
      if (!Array.isArray(j?.days)) throw new Error('bad')
      setWeek(j)
      setErr(false)
    } catch {
      setErr(true)
    }
  }, [])
  useEffect(() => {
    void load(from)
    const t = setInterval(() => load(from), 60_000)
    return () => clearInterval(t)
  }, [from, load])

  const shown = week ? (day && week.days.some((d) => d.date === day) ? day : week.days.some((d) => d.date === week.today) ? week.today : week.days[0].date) : null
  const events = useMemo(() => week?.days.find((d) => d.date === shown)?.events ?? [], [week, shown])

  // finished tasks are the frequent, low-value ones: keep the newest few, fold the rest
  const doneTasks = events.filter((e) => e.kind === 'task' && e.done)
  const folded = unfold ? [] : doneTasks.slice(0, Math.max(0, doneTasks.length - DONE_TASKS_SHOWN))
  const list = events.filter((e) => !folded.includes(e))

  const go = (n: number) => {
    if (!week) return
    setFrom(addDays(week.from, n * 7))
    setDay(null)
    setUnfold(false)
  }

  if (!week) return <p className="lv-br-empty lv-tk-empty">{err ? t('日程暂时读不到，稍后自动重试') : t('正在打开…')}</p>
  if (sheet === 'classes') return <ClassesSheet today={week.today} onClose={() => setSheet(null)} onChanged={() => void load(from)} />
  if (sheet?.cls) return <ClassOnce e={sheet} onClose={() => setSheet(null)} onChanged={() => void load(from)} />

  const p = parts(shown!)
  const en = getLang() === 'en'
  const title = en
    ? `${shown === week.today ? 'Today · ' : ''}${WEEKDAY_EN[p.wd]}, ${MONTH_EN[p.m - 1]} ${p.d}`
    : `${shown === week.today ? '今天 · ' : ''}${p.m}月${p.d}日 周${WEEKDAY[p.wd]}`
  const first = parts(week.days[0].date)

  return (
    <div className="lv-cal">
      <div className="lv-cal-nav">
        <button onClick={() => go(-1)} aria-label={t('上一周')}>
          ‹
        </button>
        <span>
          {en ? `Week of ${MONTH_EN[first.m - 1]} ${first.d}` : `${first.m}月${first.d}日 那一周`}
        </span>
        {from && (
          <button className="lv-cal-back" onClick={() => (setFrom(null), setDay(null))}>
            {t('回到今天')}
          </button>
        )}
        <button className="lv-cal-back" onClick={() => setSheet('classes')} title={t('每周的课，和给 Luna 的订阅')}>
          {t('课表')}
        </button>
        <button onClick={() => go(1)} aria-label={t('下一周')}>
          ›
        </button>
      </div>

      <div className="lv-cal-week" role="tablist" aria-label={t('这一周')}>
        {week.days.map((d) => {
          const q = parts(d.date)
          const busy = d.events.some((e) => e.kind !== 'brief')
          return (
            <button
              key={d.date}
              role="tab"
              aria-selected={d.date === shown}
              className={`${d.date === shown ? 'on' : ''}${d.date === week.today ? ' today' : ''}`}
              onClick={() => (setDay(d.date), setUnfold(false))}
            >
              <small>{d.date === week.today ? t('今天') : wdName(q.wd)}</small>
              <b>{q.d}</b>
              <i className={busy ? 'y' : ''} />
            </button>
          )
        })}
      </div>

      <p className="lv-cal-day">{title}</p>
      {err && <p className="lv-br-err lv-tk-err">{t('日程暂时读不到，稍后自动重试')}</p>}
      {week.problems?.map((x) => (
        <p key={x} className="lv-br-err lv-tk-err">
          {tx(x)}
        </p>
      ))}

      {list.length === 0 ? (
        <p className="lv-br-empty lv-tk-empty">{t('这天没有安排，空着也挺好 ✿')}</p>
      ) : (
        <ul className="lv-cal-list">
          {list.map((e) => (
            <EventRow
              key={e.id}
              e={e}
              tz={week.tz}
              onOpen={e.cls ? () => setSheet(e) : e.href ? () => onOpenHref(e.href!) : e.kind === 'task' || e.kind === 'brief' ? () => onOpenTeam(e.team) : undefined}
            />
          ))}
        </ul>
      )}
      {folded.length > 0 && (
        <button className="lv-cal-more" onClick={() => setUnfold(true)}>
          {t('还有 {n} 件做完的任务 · 已折叠', { n: folded.length })}
        </button>
      )}

      {!week.sources.classes && <p className="lv-cal-hint">{t('课还没排进来：点上面的「课表」，把每周的课填一次，Luna 也能读到。')}</p>}
      {week.sources.brief && !week.sources.calendar && <p className="lv-cal-hint">{t('会议、面试、通话还没接上：把 Google 日历的「iCal 格式的私密地址」放进服务器设置 CALENDAR_ICS_URLS，就会出现在这里。')}</p>}
    </div>
  )
}
