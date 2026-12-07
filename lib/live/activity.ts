import { db } from '@/lib/db'
import { mine } from '@/lib/live/scope'
import type { LiveEvent, LiveEventKind, TeamId } from '@/lib/live/teams'

/**
 * What the animals really did, one row per event, so the office moves only when something real happens.
 *
 * Before this, a room looked "busy" whenever it had something on its plate (homework due this week, today's leads),
 * so Jason could not tell an animal at its desk from one actually doing work. Now every place that does real work
 * writes an event here, and the office reads the animal's mood and its 动态 list from these rows only.
 *
 * Stored as AgentAction rows (action = "act", agent = team id, target = kind, detail = JSON { text, to? }) so
 * preview deploys, which never change the database schema, can use them. Kept for 14 days.
 *
 * These rows are also what the manager's local journal (later: Markdown on Jason's own computer) is built from.
 */

export const ACTIVITY_ACTION = 'act'
const KINDS: LiveEventKind[] = ['start', 'done', 'blocked', 'error', 'needs_you', 'handoff']
const TEXT_CHARS = 160
const KEEP_MS = 14 * 86_400_000

/** A start with no done after it is "working" for this long; after that the run is taken as gone. */
export const WORKING_MS = 20 * 60_000
/** Work that took seconds (a batch of mail) keeps the animal at its desk this long, so it can be seen at all. */
export const JUST_DONE_MS = 3 * 60_000

/**
 * Writes one event. Never throws: logging must not break the work it describes.
 * `userId`: whose office it shows in. Left out by owner-only features (mail, revenue, the bridge): the owner's.
 */
export async function logActivity(team: TeamId, kind: LiveEventKind, text: string, opts: { to?: TeamId; userId?: string } = {}): Promise<void> {
  try {
    const detail = JSON.stringify({ text: text.replace(/\s+/g, ' ').trim().slice(0, TEXT_CHARS), ...(opts.to ? { to: opts.to } : {}) })
    await db.agentAction.create({ data: { userId: opts.userId ?? null, agent: team, action: ACTIVITY_ACTION, target: kind, detail } })
    // Old rows go now and then, not on every write.
    if (Math.random() < 0.05) await db.agentAction.deleteMany({ where: { action: ACTIVITY_ACTION, createdAt: { lt: new Date(Date.now() - KEEP_MS) } } })
  } catch (err) {
    console.error('[activity] could not log', team, kind, err)
  }
}

export type ActivityRow = { team: TeamId; kind: LiveEventKind; text: string; to?: TeamId; at: Date }

export async function recentActivity(userId: string, sinceMs = 2 * 86_400_000, take = 300): Promise<ActivityRow[]> {
  const rows = await db.agentAction.findMany({
    where: { ...mine(userId), action: ACTIVITY_ACTION, createdAt: { gte: new Date(Date.now() - sinceMs) } },
    orderBy: { createdAt: 'desc' },
    take,
    select: { agent: true, target: true, detail: true, createdAt: true },
  })
  const out: ActivityRow[] = []
  for (const r of rows) {
    if (!KINDS.includes(r.target as LiveEventKind)) continue
    let text = ''
    let to: TeamId | undefined
    try {
      const j = JSON.parse(r.detail ?? '{}')
      if (typeof j?.text === 'string') text = j.text
      if (typeof j?.to === 'string') to = j.to as TeamId
    } catch {}
    out.push({ team: r.agent as TeamId, kind: r.target as LiveEventKind, text, to, at: r.createdAt })
  }
  return out
}

/**
 * Is this animal really working right now? Only if its newest event is a start less than WORKING_MS old, or it
 * finished something in the last JUST_DONE_MS. `rows` is newest first. A handoff to this animal counts as work
 * arriving, so the receiver sits down too.
 */
export function isWorking(team: TeamId, rows: ActivityRow[], now = Date.now()): boolean {
  const last = rows.find((r) => r.team === team || (r.kind === 'handoff' && r.to === team))
  if (!last) return false
  const age = now - last.at.getTime()
  if (last.kind === 'start') return age < WORKING_MS
  if (last.kind === 'handoff' && last.to === team) return age < JUST_DONE_MS
  if (last.kind === 'done') return age < JUST_DONE_MS
  return false
}

const ago = (d: Date, now: number) => {
  const m = Math.round((now - d.getTime()) / 60_000)
  return m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.round(m / 60)} 小时前` : `${Math.round(m / 1440)} 天前`
}

/** The room's 动态: its own events and handoffs it received, newest first. */
export function feedOf(team: TeamId, rows: ActivityRow[], now = Date.now(), take = 6): LiveEvent[] {
  return rows
    .filter((r) => r.team === team || (r.kind === 'handoff' && r.to === team))
    .slice(0, take)
    .map((r) => ({
      kind: r.kind,
      text: r.text,
      at: ago(r.at, now),
      iso: r.at.toISOString(),
      ...(r.kind === 'handoff' ? (r.team === team ? { to: r.to } : { from: r.team }) : {}),
    }))
}
