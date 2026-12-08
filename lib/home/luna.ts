import { db } from '@/lib/db'
import { addDays, meetingsBetween, todayKey, type ClassMeeting } from '@/lib/school/classes'

/**
 * Luna on the HUD (/hud): the owner's portrait second screen, on all day.
 *
 * Luna is the user's voice assistant in Home Assistant. HA posts to /api/home/luna with the user's home key
 * ("kerohome_…", lib/live/engine-key.ts), one JSON body that may hold any of:
 *
 *   say      { who: "me" | "luna", text, ref? }   one line of the conversation. Same `ref` again = that line
 *                                                  grew (Luna is still speaking), so it is replaced, not added.
 *   status   "idle" | "listening" | "thinking" | "speaking"
 *   home     { lights: string[], openings: string[], leaks: string[], lowBattery: [{ name, pct }] }
 *   weather  { temp, text, low?, high?, place? }
 *   voice    { used, limit, resetAt? }           ElevenLabs characters this period (resetAt: unix seconds or ISO)
 *
 * The HUD reads it back with hudSnapshot(): the last lines of today's conversation, the state, and the next class
 * from 课表 (lib/school/classes.ts). Everything is scoped to the key's user. Text is plain: the page never
 * renders it as HTML.
 */

export type Who = 'me' | 'luna'
export type LunaStatus = 'idle' | 'listening' | 'thinking' | 'speaking'
export type HomeFacts = { lights: string[]; openings: string[]; leaks: string[]; lowBattery: { name: string; pct: number }[] }
export type Weather = { temp: number; text: string; low: number | null; high: number | null; place: string | null }
export type Voice = { used: number; limit: number; resetAt: string | null }
export type LunaLineView = { id: string; who: Who; text: string; at: string }
export type LunaPush = {
  say?: { who: Who; text: string; ref: string | null }
  status?: LunaStatus
  home?: HomeFacts
  weather?: Weather
  voice?: Voice
}

export const STATUSES: LunaStatus[] = ['idle', 'listening', 'thinking', 'speaking']
const MAX_TEXT = 2000
const KEEP_LINES = 200
const SHOW_LINES = 30
/** A conversation older than this is not shown: the screen starts clean after a quiet night. */
const SHOW_HOURS = 12
/** "speaking" / "listening" that HA never cleared (a lost call) falls back to idle after this. */
const STATUS_STALE_MS = 2 * 60_000

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const s = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
  return s ? s.slice(0, max) : null
}
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}
const names = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => str(x, 40)).filter((x): x is string => !!x).slice(0, 30) : []

/** Checks what Home Assistant sent. Parts that are missing are left alone; a malformed part is an error. */
export function parsePush(b: any): LunaPush | { error: string } {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'JSON object expected' }
  const out: LunaPush = {}
  if (b.say !== undefined) {
    const who = b.say?.who === 'luna' ? 'luna' : b.say?.who === 'me' || b.say?.who === 'user' ? 'me' : null
    const text = str(b.say?.text, MAX_TEXT)
    if (!who || !text) return { error: 'say needs who ("me" or "luna") and text' }
    out.say = { who, text, ref: str(b.say?.ref, 64) }
  }
  if (b.status !== undefined) {
    if (!STATUSES.includes(b.status)) return { error: `status is one of ${STATUSES.join(', ')}` }
    out.status = b.status
  }
  if (b.home !== undefined) {
    if (!b.home || typeof b.home !== 'object') return { error: 'home must be an object' }
    const low = Array.isArray(b.home.lowBattery) ? b.home.lowBattery : []
    out.home = {
      lights: names(b.home.lights),
      openings: names(b.home.openings),
      leaks: names(b.home.leaks),
      lowBattery: low
        .map((x: any) => ({ name: str(x?.name, 40), pct: num(x?.pct) }))
        .filter((x: any) => x.name && x.pct !== null)
        .map((x: any) => ({ name: x.name, pct: Math.max(0, Math.min(100, Math.round(x.pct))) }))
        .slice(0, 20),
    }
  }
  if (b.weather !== undefined) {
    const temp = num(b.weather?.temp)
    if (temp === null) return { error: 'weather needs temp' }
    out.weather = { temp: Math.round(temp), text: str(b.weather?.text, 20) ?? '', low: round(num(b.weather?.low)), high: round(num(b.weather?.high)), place: str(b.weather?.place, 20) }
  }
  if (b.voice !== undefined) {
    const used = num(b.voice?.used)
    const limit = num(b.voice?.limit)
    if (used === null || limit === null || limit <= 0 || used < 0) return { error: 'voice needs used and limit (characters)' }
    out.voice = { used: Math.round(used), limit: Math.round(limit), resetAt: resetDate(b.voice?.resetAt) }
  }
  if (!out.say && !out.status && !out.home && !out.weather && !out.voice) return { error: 'nothing to save: send say, status, home, weather or voice' }
  return out
}

const round = (n: number | null) => (n === null ? null : Math.round(n))
function resetDate(v: unknown): string | null {
  const n = num(v)
  const d = n !== null ? new Date(n < 1e11 ? n * 1000 : n) : typeof v === 'string' ? new Date(v) : null
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null
}

/** Saves one push for the user. */
export async function savePush(userId: string, p: LunaPush): Promise<void> {
  if (!userId) throw new Error('luna: no user')
  if (p.say) {
    const since = new Date(Date.now() - 10 * 60_000)
    const same = p.say.ref ? await db.lunaLine.findFirst({ where: { userId, ref: p.say.ref, createdAt: { gte: since } }, select: { id: true } }) : null
    if (same) await db.lunaLine.update({ where: { id: same.id }, data: { text: p.say.text, who: p.say.who } })
    else {
      await db.lunaLine.create({ data: { userId, who: p.say.who, text: p.say.text, ref: p.say.ref } })
      const old = await db.lunaLine.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, skip: KEEP_LINES, take: 50, select: { id: true } })
      if (old.length) await db.lunaLine.deleteMany({ where: { userId, id: { in: old.map((r: any) => r.id) } } })
    }
  }
  // Luna answering implies she is speaking, unless HA said otherwise in the same call
  const status = p.status ?? (p.say?.who === 'luna' ? 'speaking' : p.say?.who === 'me' ? 'thinking' : undefined)
  const data: Record<string, unknown> = {}
  if (status) data.status = status
  if (p.home) data.home = p.home
  if (p.weather) data.weather = p.weather
  if (p.voice) data.voice = p.voice
  if (Object.keys(data).length) await db.lunaState.upsert({ where: { userId }, create: { userId, ...data }, update: data })
}

export type NextClass = { day: 'today' | 'tomorrow'; start: string; title: string; location: string | null; count: number }
export type HudSnapshot = {
  status: LunaStatus
  lines: LunaLineView[]
  home: HomeFacts | null
  weather: Weather | null
  voice: Voice | null
  nextClass: NextClass | null
  updatedAt: string | null
}

/** Today's first class still to come, else tomorrow's first; canceled meetings do not count. */
export function pickNextClass(meetings: ClassMeeting[], today: string, nowHm: string): NextClass | null {
  const live = meetings.filter((m) => m.status !== 'canceled').sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))
  const todays = live.filter((m) => m.date === today)
  const left = todays.filter((m) => m.end > nowHm)
  if (left.length) return { day: 'today', start: left[0].start, title: left[0].title, location: left[0].location, count: todays.length }
  const tomorrow = live.filter((m) => m.date === addDays(today, 1))
  if (tomorrow.length) return { day: 'tomorrow', start: tomorrow[0].start, title: tomorrow[0].title, location: tomorrow[0].location, count: tomorrow.length }
  return null
}

export async function hudSnapshot(userId: string, now = Date.now()): Promise<HudSnapshot> {
  if (!userId) throw new Error('luna: no user')
  const today = todayKey(now)
  const [rows, state, meetings] = await Promise.all([
    db.lunaLine.findMany({ where: { userId, createdAt: { gte: new Date(now - SHOW_HOURS * 3600_000) } }, orderBy: { createdAt: 'desc' }, take: SHOW_LINES }),
    db.lunaState.findUnique({ where: { userId } }),
    meetingsBetween(userId, today, addDays(today, 1)),
  ])
  const nowHm = new Intl.DateTimeFormat('en-GB', { timeZone: process.env.SCHOOL_TZ || 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(now))
  let status: LunaStatus = (state?.status as LunaStatus) ?? 'idle'
  if (status !== 'idle' && state?.updatedAt && now - new Date(state.updatedAt).getTime() > STATUS_STALE_MS) status = 'idle'
  return {
    status,
    lines: rows.reverse().map((r: any) => ({ id: r.id, who: r.who === 'luna' ? 'luna' : 'me', text: r.text, at: new Date(r.createdAt).toISOString() })),
    home: (state?.home as HomeFacts) ?? null,
    weather: (state?.weather as Weather) ?? null,
    voice: (state?.voice as Voice) ?? null,
    nextClass: pickNextClass(meetings, today, nowHm),
    updatedAt: state?.updatedAt ? new Date(state.updatedAt).toISOString() : null,
  }
}
