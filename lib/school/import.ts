import Anthropic from '@anthropic-ai/sdk'
import { parseClass, type ClassInput } from '@/lib/school/classes'
import { SCHOOL_TZ } from '@/lib/school/canvas'

/**
 * 上传课表 (墨白): turn a file Jason already has into weekly classes, so he does not type them in.
 *
 *  · a calendar file (.ics) — read here, no AI: every weekly repeating event becomes a class.
 *  · a screenshot or a PDF (the school portal's schedule page) — read by Claude (ANTHROPIC_API_KEY).
 *
 * Nothing is saved here. The 课表 sheet shows what was found, Jason ticks what is right, and each one goes through
 * the normal POST /api/school/classes (same checks, same 40-class limit). Every class is run through parseClass,
 * so whatever the model returns, only well-formed classes come out.
 */

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const
export const MAX_UPLOAD = 10 * 1024 * 1024

export type ImportResult = { classes: ClassInput[]; note?: string } | { error: string }

export const aiConfigured = () => (process.env.ANTHROPIC_API_KEY ?? '').trim().length > 0

const MODEL = (process.env.SCHOOL_IMPORT_MODEL ?? 'claude-opus-5-5').trim()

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

// ── a screenshot or a PDF (Claude) ──

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['classes', 'note'],
  properties: {
    note: { type: 'string', description: 'One short sentence in Chinese about anything unclear, or an empty string.' },
    classes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'location', 'weekdays', 'start', 'end', 'from', 'until'],
        properties: {
          title: { type: 'string' },
          location: { type: 'string', description: 'Room and building, or empty string' },
          weekdays: { type: 'array', items: { type: 'integer' }, description: '0 = Sunday … 6 = Saturday' },
          start: { type: 'string', description: '24-hour HH:MM' },
          end: { type: 'string', description: '24-hour HH:MM' },
          from: { type: 'string', description: 'First day of the term as YYYY-MM-DD, or empty string' },
          until: { type: 'string', description: 'Last day of the term as YYYY-MM-DD, or empty string' },
        },
      },
    },
  },
} as const

const PROMPT = `This is a student's class schedule (a screenshot or PDF from a school portal). List every class meeting that repeats weekly.
- One entry per class per distinct time slot. A lecture on Mon/Wed 9:30–10:45 is one entry with weekdays [1, 3]. A lab at a different time is its own entry; add "Lab" / "Discussion" etc. to the title when the schedule names the section type.
- title: the course code and short name as shown, e.g. "CS 101 Intro to Programming". Keep the original language.
- weekdays: 0 = Sunday, 1 = Monday … 6 = Saturday. Read abbreviations like M T W R F, MWF, TTh, 一 二 三.
- start / end: 24-hour HH:MM.
- location: building and room if shown, else "".
- from / until: term start and end dates if shown, else "".
- Skip online classes with no meeting time, office hours, and exams on a single date.
If the file is not a class schedule, return no classes and say so in note (Chinese).`

export async function classesFromFile(bytes: Buffer, mime: string): Promise<ImportResult> {
  if (!aiConfigured()) return { error: '还没接上识图：在服务器环境变量里加 ANTHROPIC_API_KEY 后才能读截图和 PDF（.ics 日历文件现在就能用）' }
  const data = bytes.toString('base64')
  const file: Anthropic.Beta.BetaContentBlockParam =
    mime === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
      : { type: 'image', source: { type: 'base64', media_type: mime as (typeof IMAGE_TYPES)[number], data } }
  const client = new Anthropic({ timeout: 55_000, maxRetries: 1 })
  try {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [file, { type: 'text', text: PROMPT }] }],
    })
    if (res.stop_reason === 'refusal') return { error: '这份文件没能读出来，换一张截图试试' }
    const text = res.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')?.text ?? ''
    let raw: any
    try {
      raw = JSON.parse(text)
    } catch {
      return { error: '没读懂这份课表，换一张清楚点的截图试试' }
    }
    const classes: ClassInput[] = []
    for (const r of Array.isArray(raw?.classes) ? raw.classes : []) {
      const c = parseClass({ ...r, from: r?.from || null, until: r?.until || null })
      if (!('error' in c)) classes.push(c)
    }
    const note = typeof raw?.note === 'string' ? raw.note.slice(0, 200) : ''
    if (!classes.length) return { error: note || '没在这份文件里找到课' }
    return { classes, ...(note ? { note } : {}) }
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { error: 'ANTHROPIC_API_KEY 不对，要换一个' }
    if (err instanceof Anthropic.RateLimitError) return { error: '识图太忙了，过一分钟再试' }
    if (err instanceof Anthropic.APIError) return { error: `识图出错了（${err.status ?? '网络'}），再试一次` }
    return { error: '识图连不上，再试一次' }
  }
}
