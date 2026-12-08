/**
 * A small iCalendar (RFC 5545) reader for the 日程 tab: meetings, interviews and calls from a calendar's private
 * iCal address (Google Calendar → Settings → 「iCal 格式的私密地址」, Outlook → 发布日历 → ICS).
 *
 * Only what a calendar of meetings needs: VEVENT with DTSTART / DTEND (UTC, TZID or all-day), SUMMARY, LOCATION,
 * STATUS, RRULE (DAILY / WEEKLY / MONTHLY with INTERVAL, COUNT, UNTIL, BYDAY), EXDATE and RECURRENCE-ID overrides.
 * Pure: no network here (lib/live/calendar.ts fetches). Everything in the feed is untrusted text and is only shown.
 */

export type IcsEvent = {
  uid: string
  title: string
  location: string
  start: number // ms, UTC
  end: number // ms, UTC
  allDay: boolean
}

type Prop = { name: string; params: Record<string, string>; value: string }
type Raw = { props: Prop[] }

const DAY = 86_400_000
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const MAX_EVENTS = 2000
const MAX_STEPS = 1500

/** Unfolds continuation lines and splits each line into name, params and value. */
function lines(text: string): Prop[] {
  const out: Prop[] = []
  const raw = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')
  for (const l of raw) {
    const colon = findColon(l)
    if (colon < 0) continue
    const head = l.slice(0, colon).split(';')
    const params: Record<string, string> = {}
    for (const p of head.slice(1)) {
      const eq = p.indexOf('=')
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '')
    }
    out.push({ name: head[0].toUpperCase(), params, value: l.slice(colon + 1) })
  }
  return out
}

/** The first colon not inside a quoted parameter value. */
function findColon(l: string): number {
  let q = false
  for (let i = 0; i < l.length; i++) {
    if (l[i] === '"') q = !q
    else if (l[i] === ':' && !q) return i
  }
  return -1
}

const unescape = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/\s+/g, ' ').trim()

/** Offset of a time zone from UTC at a moment, in ms (positive east of UTC). */
function tzOffset(tz: string, utcMs: number): number {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    const p = Object.fromEntries(f.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]))
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second)
    return asUtc - Math.floor(utcMs / 1000) * 1000
  } catch {
    return 0
  }
}

/** A wall-clock time in a zone → UTC ms (two passes, right across DST changes). */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): number {
  const guess = Date.UTC(y, mo, d, h, mi, s)
  const first = guess - tzOffset(tz, guess)
  return guess - tzOffset(tz, first)
}

/** DTSTART-style value → { ms, allDay }. Floating times are read in `fallbackTz`. */
function parseTime(value: string, params: Record<string, string>, fallbackTz: string): { ms: number; allDay: boolean } | null {
  const v = value.trim()
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/)
  if (!m) return null
  const [, y, mo, d, h, mi, s, z] = m
  if (params.VALUE === 'DATE' || h === undefined) return { ms: Date.UTC(+y, +mo - 1, +d), allDay: true }
  if (z) return { ms: Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0)), allDay: false }
  const tz = params.TZID && isZone(params.TZID) ? params.TZID : fallbackTz
  return { ms: zonedToUtc(+y, +mo - 1, +d, +h, +mi, +(s ?? 0), tz), allDay: false }
}

function isZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

function parseDuration(v: string): number {
  const m = v.match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/)
  if (!m) return 0
  const ms = ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 24 * 3600 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000
  return m[1] === '-' ? -ms : ms
}

function blocks(props: Prop[]): Raw[] {
  const out: Raw[] = []
  let cur: Raw | null = null
  let depth = 0 // nested components inside a VEVENT (VALARM) are skipped
  for (const p of props) {
    if (p.name === 'BEGIN' && p.value.toUpperCase() === 'VEVENT') {
      cur = { props: [] }
      depth = 0
    } else if (cur && p.name === 'BEGIN') depth++
    else if (cur && p.name === 'END' && p.value.toUpperCase() !== 'VEVENT') depth--
    else if (cur && p.name === 'END') {
      out.push(cur)
      cur = null
      if (out.length >= MAX_EVENTS) break
    } else if (cur && depth === 0) cur.props.push(p)
  }
  return out
}

type Rule = { freq: 'DAILY' | 'WEEKLY' | 'MONTHLY'; interval: number; count?: number; until?: number; byday: number[] }

function parseRule(v: string, tz: string): Rule | null {
  const kv = Object.fromEntries(v.split(';').map((p) => p.split('=') as [string, string]).filter((p) => p.length === 2).map(([k, x]) => [k.toUpperCase(), x]))
  const freq = kv.FREQ?.toUpperCase()
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY') return null
  const until = kv.UNTIL ? parseTime(kv.UNTIL, {}, tz)?.ms : undefined
  const byday = (kv.BYDAY ?? '')
    .split(',')
    .map((d) => WEEKDAYS.indexOf(d.replace(/^[+-]?\d+/, '').toUpperCase()))
    .filter((i) => i >= 0)
  return { freq, interval: Math.max(1, +(kv.INTERVAL ?? 1) || 1), count: kv.COUNT ? Math.max(1, +kv.COUNT) : undefined, until, byday }
}

/** Wall-clock parts of a moment in a zone. */
function parts(ms: number, tz: string) {
  const local = ms + tzOffset(tz, ms)
  const d = new Date(local)
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), wd: d.getUTCDay() }
}

/** Start times of a recurring event inside [from, to), at most MAX_STEPS steps from its first start. */
function expand(start: number, allDay: boolean, rule: Rule, tz: string, from: number, to: number): number[] {
  const zone = allDay ? 'UTC' : tz
  const p0 = parts(start, zone)
  const at = (y: number, mo: number, d: number) => (allDay ? Date.UTC(y, mo, d) : zonedToUtc(y, mo, d, p0.h, p0.mi, p0.s, zone))
  const out: number[] = []
  let n = 0
  const take = (ms: number): boolean => {
    if (ms < start) return true
    if (rule.until !== undefined && ms > rule.until) return false
    n++
    if (rule.count !== undefined && n > rule.count) return false
    if (ms >= to) return false
    if (ms >= from) out.push(ms)
    return true
  }
  for (let i = 0; i < MAX_STEPS; i++) {
    if (rule.freq === 'DAILY') {
      if (!take(at(p0.y, p0.mo, p0.d + i * rule.interval))) break
    } else if (rule.freq === 'WEEKLY') {
      const days = rule.byday.length ? [...rule.byday].sort() : [p0.wd]
      const weekStart = p0.d - p0.wd + i * 7 * rule.interval // Sunday of that week
      let go = true
      for (const wd of days) if (!(go = take(at(p0.y, p0.mo, weekStart + wd)))) break
      if (!go) break
    } else {
      const ms = at(p0.y, p0.mo + i * rule.interval, p0.d)
      if (parts(ms, zone).d !== p0.d) continue // no 31st in that month
      if (!take(ms)) break
    }
  }
  return out
}

/** Every event (and every occurrence of a recurring one) that overlaps [from, to). */
export function parseIcs(text: string, from: number, to: number, fallbackTz: string): IcsEvent[] {
  const all = lines(text)
  const calTz = all.find((p) => p.name === 'X-WR-TIMEZONE')?.value.trim()
  const tz = calTz && isZone(calTz) ? calTz : fallbackTz
  const out: IcsEvent[] = []
  const overrides = new Map<string, Set<number>>() // uid → RECURRENCE-ID starts replaced by their own VEVENT

  const evs = blocks(all).map((b) => {
    const get = (n: string) => b.props.find((p) => p.name === n)
    return { b, get, uid: get('UID')?.value.trim() ?? '' }
  })
  for (const e of evs) {
    const rid = e.get('RECURRENCE-ID')
    if (!rid) continue
    const t = parseTime(rid.value, rid.params, tz)
    if (!t) continue
    if (!overrides.has(e.uid)) overrides.set(e.uid, new Set())
    overrides.get(e.uid)!.add(t.ms)
  }

  for (const e of evs) {
    if ((e.get('STATUS')?.value ?? '').toUpperCase() === 'CANCELLED') continue
    const ds = e.get('DTSTART')
    const st = ds && parseTime(ds.value, ds.params, tz)
    if (!st) continue
    const de = e.get('DTEND')
    const en = de && parseTime(de.value, de.params, tz)
    const dur = en ? en.ms - st.ms : e.get('DURATION') ? parseDuration(e.get('DURATION')!.value) : st.allDay ? DAY : 0
    const title = unescape(e.get('SUMMARY')?.value ?? '') || '（无标题）'
    const location = unescape(e.get('LOCATION')?.value ?? '')
    const mk = (start: number): IcsEvent => ({ uid: e.uid, title, location, start, end: start + Math.max(0, dur), allDay: st.allDay })

    const rr = e.get('RRULE')
    const rule = rr && !e.get('RECURRENCE-ID') ? parseRule(rr.value, tz) : null
    if (!rule) {
      if (st.ms < to && st.ms + Math.max(dur, 1) > from) out.push(mk(st.ms))
      continue
    }
    const skip = new Set<number>(overrides.get(e.uid) ?? [])
    for (const ex of e.b.props.filter((p) => p.name === 'EXDATE'))
      for (const v of ex.value.split(',')) {
        const t = parseTime(v, ex.params, tz)
        if (t) skip.add(t.ms)
      }
    for (const ms of expand(st.ms, st.allDay, rule, tz, from - Math.max(dur, 0), to)) if (!skip.has(ms)) out.push(mk(ms))
  }
  return out.sort((a, b) => a.start - b.start)
}
