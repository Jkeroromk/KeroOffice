/**
 * What is due on Canvas, for 墨白 (the school team).
 *
 * Read-only: one call to Canvas's planner with Jason's personal access token.
 * Nothing is ever submitted from here: handing in work is Jason's own click.
 *
 * Env: CANVAS_BASE_URL (e.g. https://yourschool.instructure.com) and CANVAS_TOKEN
 * (Canvas → Account → Settings → New Access Token). Without both, the school
 * team simply stays "not at work yet".
 */

const BASE = (process.env.CANVAS_BASE_URL ?? '').trim().replace(/\/+$/, '')
const TOKEN = (process.env.CANVAS_TOKEN ?? '').trim()
export const SCHOOL_TZ = (process.env.SCHOOL_TZ ?? 'America/New_York').trim()

export const canvasConfigured = () => BASE.startsWith('https://') && TOKEN.length > 0

export type Due = {
  id: string
  title: string
  course: string
  kind: 'assignment' | 'quiz' | 'discussion' | 'other'
  dueAt: string // ISO
  url: string | null
  submitted: boolean
  missing: boolean
  points: number | null
}

export type DueList = { ok: true; items: Due[]; fetchedAt: string } | { ok: false; error: string }

const KIND: Record<string, Due['kind']> = { assignment: 'assignment', quiz: 'quiz', discussion_topic: 'discussion' }

/** Everything with a due date from 2 days ago (to catch what was missed) to `days` ahead. */
export async function canvasDue(days = 14): Promise<DueList> {
  if (!canvasConfigured()) return { ok: false, error: 'not-configured' }
  const start = new Date(Date.now() - 2 * 86_400_000).toISOString()
  const end = new Date(Date.now() + days * 86_400_000).toISOString()
  const url = `${BASE}/api/v1/planner/items?start_date=${encodeURIComponent(start)}&end_date=${encodeURIComponent(end)}&per_page=100&order=asc`
  try {
    // Cached for 10 minutes: the office polls often, Canvas need not hear about it.
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${TOKEN}`, accept: 'application/json' },
      next: { revalidate: 600 },
      signal: AbortSignal.timeout(12_000),
    })
    if (res.status === 401) return { ok: false, error: 'Canvas token 失效了，要换一个' }
    if (!res.ok) return { ok: false, error: `Canvas 回了 HTTP ${res.status}` }
    const rows = (await res.json()) as any[]
    if (!Array.isArray(rows)) return { ok: false, error: 'Canvas 回的不是列表' }
    const items: Due[] = []
    for (const r of rows) {
      const kind = KIND[String(r?.plannable_type)]
      if (!kind) continue // notes, calendar events, announcements, pages
      const p = r?.plannable ?? {}
      const dueAt = p.due_at ?? p.todo_date ?? r?.plannable_date
      if (!dueAt || Number.isNaN(Date.parse(dueAt))) continue
      const s = r?.submissions && typeof r.submissions === 'object' ? r.submissions : {}
      const done = r?.planner_override?.marked_complete === true
      items.push({
        id: `${r.plannable_type}:${r.plannable_id}`,
        title: String(p.title ?? p.name ?? '（没有标题）').slice(0, 160),
        course: String(r?.context_name ?? '').slice(0, 80),
        kind,
        dueAt: new Date(dueAt).toISOString(),
        url: typeof r?.html_url === 'string' ? (r.html_url.startsWith('http') ? r.html_url : `${BASE}${r.html_url}`) : null,
        submitted: done || s.submitted === true || s.graded === true || s.excused === true,
        missing: s.missing === true,
        points: typeof p.points_possible === 'number' ? p.points_possible : null,
      })
    }
    items.sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    return { ok: true, items, fetchedAt: new Date().toISOString() }
  } catch (err) {
    return { ok: false, error: `连不上 Canvas：${String((err as Error)?.message ?? err).slice(0, 80)}` }
  }
}

const HOUR = 3_600_000

/** "今天 23:59" · "明天 09:00" · "周四 23:59" · "12月9日 23:59", in the school's time zone. */
export function dueLabel(iso: string, now = Date.now()): string {
  const d = new Date(iso)
  const day = (t: Date | number) => new Intl.DateTimeFormat('en-CA', { timeZone: SCHOOL_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t)
  const time = new Intl.DateTimeFormat('zh-CN', { timeZone: SCHOOL_TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  const diff = Math.round((Date.parse(`${day(d)}T00:00:00Z`) - Date.parse(`${day(now)}T00:00:00Z`)) / 86_400_000)
  if (diff === 0) return `今天 ${time}`
  if (diff === 1) return `明天 ${time}`
  if (diff === -1) return `昨天 ${time}`
  if (diff > 1 && diff < 7) return `${new Intl.DateTimeFormat('zh-CN', { timeZone: SCHOOL_TZ, weekday: 'short' }).format(d)} ${time}`
  return `${new Intl.DateTimeFormat('zh-CN', { timeZone: SCHOOL_TZ, month: 'numeric', day: 'numeric' }).format(d)} ${time}`
}

/** "还剩 5 小时" · "还剩 3 天" · "过期 2 小时". */
export function leftLabel(iso: string, now = Date.now()): string {
  const ms = Date.parse(iso) - now
  const abs = Math.abs(ms)
  const n = abs < HOUR ? `${Math.max(1, Math.round(abs / 60_000))} 分钟` : abs < 48 * HOUR ? `${Math.round(abs / HOUR)} 小时` : `${Math.round(abs / (24 * HOUR))} 天`
  return ms >= 0 ? `还剩 ${n}` : `过期 ${n}`
}

export const KIND_NAME: Record<Due['kind'], string> = { assignment: '作业', quiz: '测验', discussion: '讨论', other: '任务' }

/** Sorted views the office and the morning brief both use. */
export function dueViews(items: Due[], now = Date.now()) {
  const open = items.filter((d) => !d.submitted)
  const ms = (d: Due) => Date.parse(d.dueAt) - now
  return {
    overdue: open.filter((d) => ms(d) < 0),
    urgent: open.filter((d) => ms(d) >= 0 && ms(d) <= 24 * HOUR),
    week: open.filter((d) => ms(d) > 24 * HOUR && ms(d) <= 7 * 24 * HOUR),
    later: open.filter((d) => ms(d) > 7 * 24 * HOUR),
    done: items.filter((d) => d.submitted && ms(d) > -2 * 24 * HOUR),
  }
}
