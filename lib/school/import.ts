import { parseClass, type ClassInput } from '@/lib/school/classes'
import { SCHOOL_TZ } from '@/lib/school/canvas'
import { relayConfigured, relayVision } from '@/lib/mail/relay'

/**
 * 上传课表 (墨白): turn a file Jason already has into weekly classes, so he does not type them in.
 *
 *  · a calendar file (.ics) — read here, no AI: every weekly repeating event becomes a class.
 *  · a screenshot or a PDF (the school portal's schedule page) — read by a free open-source model on Cloudflare
 *    Workers AI, through the mail relay (workers/mail-relay /vision). No extra key: it uses the relay's.
 *
 * Nothing is saved here. The 课表 sheet shows what was found, Jason ticks what is right, and each one goes through
 * the normal POST /api/school/classes (same checks, same 40-class limit). Every class is run through parseClass,
 * so whatever the model returns, only well-formed classes come out.
 */

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const
export const MAX_UPLOAD = 5 * 1024 * 1024 // the relay takes up to 8 MB of base64

export type ImportResult = { classes: ClassInput[]; note?: string } | { error: string }

// ── a calendar file (pure) ──

const BYDAY: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }

/** Unfolds lines (RFC 5545 3.1) and splits "NAME;PARAMS:VALUE". */
function icsLines(text: string) {
  return text
    .replace(/\r\n[ \t]/g, '')
    .replace(/\n[ \t]/g, '')
    .split(/\r?\n/)
    .map((l) => {
      const i = l.indexOf(':')
      if (i < 0) return null
      const head = l.slice(0, i)
      const [name, ...params] = head.split(';')
      const p: Record<string, string> = {}
      for (const x of params) {
        const [k, v] = x.split('=')
        if (k && v) p[k.toUpperCase()] = v.replace(/^"|"$/g, '')
      }
      return { name: name.toUpperCase(), params: p, value: l.slice(i + 1) }
    })
    .filter((x): x is { name: string; params: Record<string, string>; value: string } => !!x)
}

const unescape = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim()

/** "20270120T093000" (+ TZID or Z) → local date, time and weekday in the school's time zone. */
function localOf(value: string, tzid: string | undefined, tz: string): { date: string; time: string; wd: number } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim())
  if (!m || !m[4]) return null
  const [, y, mo, d, h, mi, , z] = m
  // A floating time or one already in the school's zone is taken as written. A UTC or other-zone time is moved
  // into the school's zone (a class at 9:30 in New York stays 9:30, whichever zone the file was written in).
  if (!z && (!tzid || tzid === tz)) {
    const date = `${y}-${mo}-${d}`
    return { date, time: `${h}:${mi}`, wd: new Date(`${date}T00:00:00Z`).getUTCDay() }
  }
  let ms = Date.UTC(+y, +mo - 1, +d, +h, +mi)
  if (!z && tzid) {
    // Wall time in tzid → UTC: guess, then correct by that zone's offset at the guess.
    const off = (at: number, zone: string) => {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((p) => [p.type, p.value]))
      return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - at
    }
    try {
      ms -= off(ms, tzid)
    } catch {
      /* unknown zone: keep as UTC */
    }
  }
  const f = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(ms).map((p) => [p.type, p.value]))
  const date = `${f.year}-${f.month}-${f.day}`
  return { date, time: `${f.hour}:${f.minute}`, wd: new Date(`${date}T00:00:00Z`).getUTCDay() }
}

/** Weekly classes in a calendar file. One-off events are left out; the same class on several days is merged. */
export function classesFromIcs(text: string, tz = SCHOOL_TZ): ImportResult {
  if (!/BEGIN:VCALENDAR/i.test(text)) return { error: '这不像日历文件（.ics）' }
  const out = new Map<string, ClassInput>()
  let ev: Record<string, { params: Record<string, string>; value: string }> | null = null
  let oneOff = 0
  for (const l of icsLines(text)) {
    if (l.name === 'BEGIN' && l.value.toUpperCase() === 'VEVENT') ev = {}
    else if (l.name === 'END' && l.value.toUpperCase() === 'VEVENT' && ev) {
      const rule = Object.fromEntries((ev.RRULE?.value ?? '').split(';').map((x) => x.split('=') as [string, string]))
      const s = ev.DTSTART && localOf(ev.DTSTART.value, ev.DTSTART.params.TZID, tz)
      const e = ev.DTEND && localOf(ev.DTEND.value, ev.DTEND.params.TZID, tz)
      if (rule.FREQ !== 'WEEKLY' || !s || !e || (rule.INTERVAL && rule.INTERVAL !== '1')) {
        if (ev.SUMMARY) oneOff++
        ev = null
        continue
      }
      const weekdays = rule.BYDAY ? rule.BYDAY.split(',').map((x) => BYDAY[x.slice(-2).toUpperCase()]).filter((x) => x !== undefined) : [s.wd]
      const until = rule.UNTIL ? localOf(rule.UNTIL.length === 8 ? `${rule.UNTIL}T000000` : rule.UNTIL, undefined, tz)?.date ?? null : null
      const c = parseClass({ title: unescape(ev.SUMMARY?.value ?? ''), location: unescape(ev.LOCATION?.value ?? ''), weekdays, start: s.time, end: e.time, from: s.date, until })
      if (!('error' in c)) {
        const key = `${c.title}|${c.start}|${c.end}|${c.location ?? ''}`
        const had = out.get(key)
        if (had) had.weekdays = [...new Set([...had.weekdays, ...c.weekdays])].sort()
        else out.set(key, c)
      }
      ev = null
    } else if (ev && ['SUMMARY', 'LOCATION', 'DTSTART', 'DTEND', 'RRULE'].includes(l.name)) ev[l.name] = { params: l.params, value: l.value }
  }
  const classes = [...out.values()]
  if (!classes.length) return { error: oneOff ? '这个日历里只有单次的活动，没找到每周重复的课' : '这个日历里没找到课' }
  return { classes, ...(oneOff ? { note: `另外 ${oneOff} 个单次活动没算进来` } : {}) }
}

// ── a screenshot or a PDF (an open-source model on Workers AI, through the mail relay) ──

const PROMPT = `This is a student's class schedule (a screenshot or a PDF from a school portal). List every class that meets every week.
Answer with JSON only, no other text, in exactly this shape:
{"classes":[{"title":"CS 101 Intro to Programming","location":"Rice Hall 130","weekdays":[1,3],"start":"09:30","end":"10:45","from":"2027-01-19","until":"2027-05-04"}],"note":""}
Rules:
- One entry per class per time slot. A lecture Mon/Wed 9:30-10:45 is one entry with weekdays [1,3]. A lab at another time is its own entry; add "Lab" / "Discussion" to the title when the schedule names the section type.
- title: course code and short name as shown, in the original language.
- weekdays: 0 = Sunday, 1 = Monday, 2 = Tuesday, 3 = Wednesday, 4 = Thursday, 5 = Friday, 6 = Saturday. Read abbreviations like M T W R F, MWF, TTh, 周一.
- start / end: 24-hour HH:MM (1:00 PM is "13:00").
- location: building and room if shown, else "".
- from / until: term start and end dates as YYYY-MM-DD if shown, else "".
- Leave out online classes with no meeting time, office hours, and one-day exams.
- note: one short sentence in Simplified Chinese about anything you were unsure of, else "".
If this is not a class schedule, answer {"classes":[],"note":"这不是课表"}.`

const DAY_WORDS: Array<[RegExp, number]> = [
  [/^(su|sun|sunday|日|周日|星期日|天|周天)$/i, 0],
  [/^(m|mo|mon|monday|一|周一|星期一)$/i, 1],
  [/^(t|tu|tue|tues|tuesday|二|周二|星期二)$/i, 2],
  [/^(w|we|wed|wednesday|三|周三|星期三)$/i, 3],
  [/^(r|th|thu|thur|thurs|thursday|四|周四|星期四)$/i, 4],
  [/^(f|fr|fri|friday|五|周五|星期五)$/i, 5],
  [/^(sa|sat|saturday|六|周六|星期六)$/i, 6],
]

/** Weekdays as numbers, whatever the model wrote ([1,3], ["Mon","Wed"], "MW", "TTh"). */
export function weekdaysOf(v: unknown): number[] {
  const one = (x: unknown): number | null => {
    if (typeof x === 'number' && Number.isInteger(x)) return x === 7 ? 0 : x >= 0 && x <= 6 ? x : null
    if (typeof x !== 'string') return null
    const t = x.trim()
    if (/^[0-7]$/.test(t)) return +t % 7
    for (const [re, d] of DAY_WORDS) if (re.test(t)) return d
    return null
  }
  const items = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,/、]+/) : []
  const out: number[] = []
  for (const x of items) {
    const d = one(x)
    if (d !== null) out.push(d)
    else if (typeof x === 'string' && /^(M|T|W|R|F|S|Th|Tu|Su|Sa)+$/.test(x.trim())) {
      // packed letters: "MWF", "TTh", "TR"
      for (const m of x.trim().match(/Th|Tu|Su|Sa|M|T|W|R|F/g) ?? []) {
        const k = one(m)
        if (k !== null) out.push(k)
      }
    }
  }
  return [...new Set(out)].sort()
}

/** "9:30", "09:30", "1:00 PM", "13:00:00" → "HH:MM", or the input as it was. */
export function timeOf(v: unknown): unknown {
  if (typeof v !== 'string') return v
  const m = /^\s*(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap])?\.?m?\.?\s*$/i.exec(v)
  if (!m) return v
  let h = +m[1]
  if (m[3]) h = (h % 12) + (/p/i.test(m[3]) ? 12 : 0)
  return h <= 23 ? `${String(h).padStart(2, '0')}:${m[2]}` : v
}

/** The classes in a model's answer: JSON (maybe inside a code fence or with words around it), each checked. */
export function classesFromAnswer(text: string): ImportResult {
  const a = text.indexOf('{')
  const b = text.lastIndexOf('}')
  let raw: any
  try {
    raw = JSON.parse(text.slice(a, b + 1))
  } catch {
    return { error: '没读懂这份课表，换一张清楚点的截图试试' }
  }
  const classes: ClassInput[] = []
  const seen = new Set<string>()
  for (const r of Array.isArray(raw?.classes) ? raw.classes : []) {
    const c = parseClass({ title: r?.title, location: r?.location, weekdays: weekdaysOf(r?.weekdays), start: timeOf(r?.start), end: timeOf(r?.end), from: r?.from || null, until: r?.until || null })
    if ('error' in c) continue
    const key = `${c.title}|${c.start}|${c.weekdays.join()}`
    if (!seen.has(key)) (seen.add(key), classes.push(c))
  }
  const note = typeof raw?.note === 'string' ? raw.note.slice(0, 200) : ''
  if (!classes.length) return { error: note || '没在这份文件里找到课' }
  return { classes, ...(note ? { note } : {}) }
}

export async function classesFromFile(bytes: Buffer, mime: string): Promise<ImportResult> {
  if (!relayConfigured()) return { error: '识图要用邮箱那边的免费 AI（mail relay），这台服务器还没接上它。.ics 日历文件现在就能用' }
  try {
    return classesFromAnswer(await relayVision(mime, bytes.toString('base64'), PROMPT))
  } catch (err) {
    console.error('[classes] import failed', err)
    return { error: '识图暂时没成功（免费额度用完时也会这样），过一会儿再试' }
  }
}
