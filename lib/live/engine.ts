import { db } from '@/lib/db'
import { logActivity } from '@/lib/live/activity'
import { TASK_ACTION, logTaskEnd, setTask, taskMessages } from '@/lib/live/tasks'
import { TEAMS, type LiveEventKind, type LiveTask, type TaskStatus, type TeamId } from '@/lib/live/teams'

/**
 * The animals on Jason's own Claude (engine/kero-engine.mjs on his PC, Claude Code headless).
 *
 * While the engine is online (it polls at least every ENGINE_ONLINE_MS), a task Jason gives an animal (its room's task
 * box or @ in the 会议室) is queued here instead of answered by the office's own models. The engine claims it, runs
 * Claude with the same role and the same read-only data the office would use (taskMessages), and posts the answer back.
 * When the PC is off, the office answers as before, so nothing waits on a sleeping computer.
 *
 * All rows are AgentAction rows (no schema change):
 *   action "engine"   one row, the heartbeat (target = engine version, detail = { at, host })
 *   action "task"     the task itself; detail.engine = "queued" | "claimed" while the engine has it
 */

export const ENGINE_ACTION = 'engine'
const ENGINE_ONLINE_MS = 2 * 60_000
const CLAIM_MAX = 2
const REPLY_CHARS = 1500
export const ENGINE_MODEL = 'Claude · 你的电脑'

export async function engineOnline(): Promise<boolean> {
  const row = await db.agentAction.findFirst({ where: { action: ENGINE_ACTION }, select: { detail: true } })
  try {
    const at = Date.parse(JSON.parse(row?.detail ?? '{}').at)
    return Number.isFinite(at) && Date.now() - at < ENGINE_ONLINE_MS
  } catch {
    return false
  }
}

async function heartbeat(version: string, host: string): Promise<void> {
  const detail = JSON.stringify({ at: new Date().toISOString(), host: host.slice(0, 60) })
  const row = await db.agentAction.findFirst({ where: { action: ENGINE_ACTION }, select: { id: true } })
  if (row) await db.agentAction.update({ where: { id: row.id }, data: { target: version.slice(0, 20), detail } })
  else await db.agentAction.create({ data: { agent: 'boss', action: ENGINE_ACTION, target: version.slice(0, 20), detail } })
}

/** Marks a freshly created task as waiting for the engine. */
export async function queueForEngine(task: LiveTask): Promise<void> {
  await db.agentAction.update({ where: { id: task.id }, data: { detail: JSON.stringify({ text: task.text, engine: 'queued' }) } })
  await logActivity(task.team, 'start', `交给你的 Claude 去办：${task.text.slice(0, 60)}`)
}

export type Claimed = { id: string; team: TeamId; char: string; text: string; messages: { role: 'system' | 'user'; content: string }[] }

/** Heartbeat, then hand out up to CLAIM_MAX queued tasks (oldest first) with what the animal may read. */
export async function claim(userId: string, version: string, host: string): Promise<Claimed[]> {
  await heartbeat(version, host)
  const rows = await db.agentAction.findMany({
    where: { action: TASK_ACTION, target: 'working', createdAt: { gte: new Date(Date.now() - 30 * 60_000) } },
    orderBy: { createdAt: 'asc' },
    take: 20,
    select: { id: true, agent: true, detail: true },
  })
  const out: Claimed[] = []
  for (const r of rows) {
    if (out.length >= CLAIM_MAX) break
    let j: any = {}
    try {
      j = JSON.parse(r.detail ?? '{}')
    } catch {}
    if (j?.engine !== 'queued' || typeof j.text !== 'string') continue
    // claim atomically: only one engine run gets it, even if two polls cross
    const got = await db.agentAction.updateMany({ where: { id: r.id, detail: r.detail }, data: { detail: JSON.stringify({ text: j.text, engine: 'claimed' }) } })
    if (got.count !== 1) continue
    const team = r.agent as TeamId
    const def = TEAMS.find((t) => t.id === team)
    if (!def) continue
    out.push({ id: r.id, team, char: def.char, text: j.text, messages: await taskMessages(userId, team, j.text) })
  }
  return out
}

/** The engine's answer for a task it claimed. */
export async function finish(id: string, status: TaskStatus, reply: string): Promise<LiveTask | null> {
  const row = await db.agentAction.findFirst({ where: { id, action: TASK_ACTION }, select: { detail: true } })
  let j: any = {}
  try {
    j = JSON.parse(row?.detail ?? '{}')
  } catch {}
  if (j?.engine !== 'claimed' || typeof j.text !== 'string') return null
  const clean = reply.trim().slice(0, REPLY_CHARS)
  const task = await setTask(id, clean ? status : 'failed', j.text, clean || '我没想出回答，再说一次试试？', ENGINE_MODEL)
  await logTaskEnd(task)
  return task
}

const KINDS: LiveEventKind[] = ['start', 'done', 'blocked', 'error', 'needs_you', 'handoff']

/** A step the engine wants in an animal's 动态 (e.g. "正在查 Stripe"). */
export async function engineEvent(team: unknown, kind: unknown, text: unknown, to?: unknown): Promise<boolean> {
  if (!TEAMS.some((t) => t.id === team) || !KINDS.includes(kind as LiveEventKind) || typeof text !== 'string' || !text.trim()) return false
  const target = TEAMS.some((t) => t.id === to) ? (to as TeamId) : undefined
  await logActivity(team as TeamId, kind as LiveEventKind, text, target ? { to: target } : {})
  return true
}
