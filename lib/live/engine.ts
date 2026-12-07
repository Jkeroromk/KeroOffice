import { db } from '@/lib/db'
import { logActivity } from '@/lib/live/activity'
import { TASK_ACTION, logTaskEnd, setTask, taskMessages } from '@/lib/live/tasks'
import { TEAMS, type LiveEventKind, type LiveTask, type TaskStatus, type TeamId } from '@/lib/live/teams'

/**
 * The animals on Jason's own Claude (engine/kero-engine.mjs on his PC, Claude Code headless).
 *
 * Every task Jason gives an animal (its room's task box or @ in the 会议室) is queued here; nothing else answers it
 * (Jason 12-07: 全部改成 Claude). The engine claims it, runs Claude with the animal's role and the read-only data it may
 * use (taskMessages), and posts the answer back. While the PC is off the task waits (up to a day, lib/live/tasks.ts)
 * and the room says so; the engine picks it up when it starts.
 *
 * All rows are AgentAction rows (no schema change):
 *   action "engine"   one row, the heartbeat (target = engine version, detail = { at, host })
 *   action "task"     the task itself; detail.engine = "queued" | "claimed" while the engine has it
 *   action "enginejob" other writing for Claude (the morning brief): target = "queued" | "claimed",
 *                     detail = { kind, ref, text, messages }; deleted once answered
 */

export const ENGINE_ACTION = 'engine'
const ENGINE_ONLINE_MS = 2 * 60_000
const CLAIM_MAX = 2
const REPLY_CHARS = 1500
export const ENGINE_MODEL = 'Claude · 你的电脑'
export const JOB_ACTION = 'enginejob'
const JOB_MAX_AGE_MS = 3 * 3600_000
export type JobKind = 'brief'
type Msg = { role: 'system' | 'user'; content: string }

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

/** Marks a task (new, or one to run again) as waiting for the engine. */
export async function queueForEngine(task: LiveTask): Promise<LiveTask> {
  const row = await db.agentAction.update({
    where: { id: task.id },
    data: { target: 'working', detail: JSON.stringify({ text: task.text, engine: 'queued' }), createdAt: new Date() },
    select: { createdAt: true },
  })
  // the animal goes to its desk when the engine claims it (claim below), not while it waits for the PC
  return { id: task.id, team: task.team, text: task.text, status: 'working', at: row.createdAt.toISOString(), queued: true }
}

/** `kind` absent: an animal's task (answer as JSON {can, reply}); "brief": plain text, as the role asks */
export type Claimed = { id: string; kind?: JobKind; team: TeamId; char: string; text: string; messages: Msg[] }

/** Something for Jason's Claude to write that is not an animal's task (see JobKind). Only while the engine is online. */
export async function queueJob(kind: JobKind, ref: string, text: string, messages: Msg[]): Promise<void> {
  await db.agentAction.create({ data: { agent: 'boss', action: JOB_ACTION, target: 'queued', detail: JSON.stringify({ kind, ref, text, messages }) } })
}

async function claimJobs(max: number): Promise<Claimed[]> {
  if (max <= 0) return []
  await db.agentAction.deleteMany({ where: { action: JOB_ACTION, createdAt: { lt: new Date(Date.now() - JOB_MAX_AGE_MS) } } })
  const rows = await db.agentAction.findMany({ where: { action: JOB_ACTION, target: 'queued' }, orderBy: { createdAt: 'asc' }, take: max, select: { id: true, detail: true } })
  const out: Claimed[] = []
  const boss = TEAMS.find((t) => t.id === 'boss')
  for (const r of rows) {
    const got = await db.agentAction.updateMany({ where: { id: r.id, target: 'queued' }, data: { target: 'claimed' } })
    if (got.count !== 1) continue
    try {
      const j = JSON.parse(r.detail ?? '{}')
      if (j?.kind === 'brief' && Array.isArray(j.messages)) out.push({ id: r.id, kind: 'brief', team: 'boss', char: boss?.char ?? '小橘', text: String(j.text ?? ''), messages: j.messages })
    } catch {}
  }
  return out
}

/** The engine's text for a job; the caller hands it to whoever asked (by kind and ref). */
export async function finishJob(id: string): Promise<{ kind: JobKind; ref: string } | null> {
  const row = await db.agentAction.findFirst({ where: { id, action: JOB_ACTION, target: 'claimed' }, select: { detail: true } })
  if (!row) return null
  await db.agentAction.deleteMany({ where: { id, action: JOB_ACTION } })
  try {
    const j = JSON.parse(row.detail ?? '{}')
    return j?.kind === 'brief' && typeof j.ref === 'string' ? { kind: 'brief', ref: j.ref } : null
  } catch {
    return null
  }
}

/** Heartbeat, then hand out up to CLAIM_MAX queued tasks (oldest first) with what the animal may read. */
export async function claim(userId: string, version: string, host: string): Promise<Claimed[]> {
  await heartbeat(version, host)
  // the brief first: it is the one with a clock on it
  const out: Claimed[] = await claimJobs(CLAIM_MAX)
  const rows = await db.agentAction.findMany({
    where: { action: TASK_ACTION, target: 'working', createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
    orderBy: { createdAt: 'asc' },
    take: 20,
    select: { id: true, agent: true, detail: true },
  })
  for (const r of rows) {
    if (out.length >= CLAIM_MAX) break
    let j: any = {}
    try {
      j = JSON.parse(r.detail ?? '{}')
    } catch {}
    if (j?.engine !== 'queued' || typeof j.text !== 'string') continue
    // claim atomically: only one engine run gets it, even if two polls cross
    const got = await db.agentAction.updateMany({ where: { id: r.id, detail: r.detail }, data: { detail: JSON.stringify({ text: j.text, engine: 'claimed', claimedAt: new Date().toISOString() }) } })
    if (got.count !== 1) continue
    const team = r.agent as TeamId
    const def = TEAMS.find((t) => t.id === team)
    if (!def) continue
    out.push({ id: r.id, team, char: def.char, text: j.text, messages: await taskMessages(userId, team, j.text) })
    await logActivity(team, 'start', `你的 Claude 接手了：${j.text.slice(0, 60)}`)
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
