import { db } from '@/lib/db'
import { logActivity } from '@/lib/live/activity'

/**
 * The Kero-Bridge runner on Jason's PC (家里的 Claude Code, 阿木's room).
 *
 * tools/runner/status.py posts its status.json here (POST /api/live/runner)
 * every time it changes, so the office, the Tauri app and the Stream Deck show
 * the same thing as the desktop orb. Kept as one AgentAction row
 * (agent = "dev", action = "runner", detail = JSON) so no schema change is needed.
 */

export const RUNNER_ACTION = 'runner'

export type RunnerState = 'running' | 'needs_you' | 'blocked' | 'done_recently' | 'idle' | 'offline'

export type RunnerStatus = {
  state: RunnerState
  paused: boolean
  task: { id: string; title: string } | null
  stage: string
  step: string | null
  started: string | null
  /** 你现在要做什么 (the orb's big line) */
  todo: string
  links: { issue?: string; pr?: string; preview?: string; report?: string }
  /** false when the status came from an interactive session, not the scheduled runner (no runner.lock) */
  alive?: boolean
  /** set by getRunner: "running" that has gone quiet, shown as offline with the task id */
  stale?: boolean
  /** when the runner wrote it (its own clock) */
  updated: string
  /** when the office received it */
  received: string
}

const STATES: RunnerState[] = ['running', 'needs_you', 'blocked', 'done_recently', 'idle']
// The runner ticks every 15 minutes when idle; much longer than that and the PC is asleep or off. During a task the
// ticks pause (one run at a time) and only the worker's stage lines arrive, which can be an hour apart in a render.
const OFFLINE_MS = 45 * 60_000
// A live run sends a stage line or an inbox heartbeat at least every ~10 min (CLAUDE.md), and the 15-min tick keeps
// going while a background render runs. Quiet for longer than this means the run is gone (2026-12-04: task 024 was
// done from an interactive session and the office showed it "running" for hours).
const OFFLINE_RUNNING_MS = 35 * 60_000
// "running" written without the runner's lock = an interactive session; give it a short grace period only.
const OFFLINE_RUNNING_NO_LOCK_MS = 10 * 60_000

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const link = (v: unknown) => {
  const s = str(v, 300)
  return /^https:\/\/(github\.com\/[\w.-]+\/|[\w.-]+\.vercel\.app\/)/.test(s) ? s : undefined
}

function stepOf(v: any): string | null {
  const [n, m] = Array.isArray(v) ? v : v && typeof v === 'object' ? [v.n, v.m] : []
  return Number.isInteger(n) && Number.isInteger(m) && m > 0 ? `${n}/${m}` : null
}

/** Takes the runner's status.json as posted and keeps only what the office shows. Null if it is not one. */
export function cleanRunner(body: any): Omit<RunnerStatus, 'received'> | null {
  if (!body || typeof body !== 'object' || !STATES.includes(body.state)) return null
  const t = body.task
  const task = t && typeof t === 'object' && /^\d{1,4}$/.test(String(t.id ?? '')) ? { id: String(t.id), title: str(t.title, 120) } : null
  const todo = Array.isArray(body.todo_for_jason) ? body.todo_for_jason.map((x: unknown) => str(x, 200)).filter(Boolean).join('；') : str(body.todo_for_jason, 300)
  const l = body.links && typeof body.links === 'object' ? body.links : {}
  return {
    state: body.state,
    paused: body.paused === true,
    task,
    stage: str(body.stage, 200),
    // status.json writes the step as {n, m} (older versions: [n, m])
    step: stepOf(body.step),
    started: str(body.started, 40) || null,
    todo: todo.slice(0, 300),
    links: { issue: link(l.issue), pr: link(l.pr), preview: link(l.preview), report: link(l.report) },
    alive: typeof body.runner_alive === 'boolean' ? body.runner_alive : undefined,
    updated: str(body.updated, 40) || new Date().toISOString(),
  }
}

export async function saveRunner(s: Omit<RunnerStatus, 'received'>): Promise<void> {
  const detail = JSON.stringify({ ...s, received: new Date().toISOString() })
  const row = await db.agentAction.findFirst({ where: { action: RUNNER_ACTION }, select: { id: true, detail: true } })
  let prev: Partial<RunnerStatus> = {}
  try {
    prev = JSON.parse(row?.detail ?? '{}')
  } catch {}
  await runnerEvents(prev, s)
  if (row) await db.agentAction.update({ where: { id: row.id }, data: { target: s.state, detail } })
  else await db.agentAction.create({ data: { agent: 'dev', action: RUNNER_ACTION, target: s.state, detail } })
}

/**
 * 阿木's 动态 from the runner's own status changes: a new task or a new stage is real work. Done, waiting on Jason and
 * blocked come from the Kero-Bridge snapshot instead (lib/live/bridge.ts), so each shows once.
 */
async function runnerEvents(prev: Partial<RunnerStatus>, s: Omit<RunnerStatus, 'received'>): Promise<void> {
  if (s.state !== 'running' || !s.task) return
  const name = `[${s.task.id}] ${s.task.title}`
  if (prev.state !== 'running' || prev.task?.id !== s.task.id) await logActivity('dev', 'start', `开始做 ${name}${s.stage ? `：${s.stage}` : ''}`)
  else if (s.stage && s.stage !== prev.stage) await logActivity('dev', 'start', `${s.task.id}${s.step ? ` (${s.step})` : ''} ${s.stage}`)
}

export async function getRunner(): Promise<RunnerStatus | null> {
  const row = await db.agentAction.findFirst({ where: { action: RUNNER_ACTION }, select: { detail: true } })
  if (!row?.detail) return null
  try {
    const s = JSON.parse(row.detail) as RunnerStatus
    const received = Date.parse(s.received)
    const age = Number.isFinite(received) ? Date.now() - received : Infinity
    if (s.state === 'running') {
      const limit = s.alive === false ? OFFLINE_RUNNING_NO_LOCK_MS : OFFLINE_RUNNING_MS
      if (age > limit) return { ...s, state: 'offline', stale: true }
      return s
    }
    if (age > OFFLINE_MS) return { ...s, state: 'offline' }
    return s
  } catch {
    return null
  }
}

/** One short line for a speech bubble or a Stream Deck key. */
export function runnerLine(r: RunnerStatus): string {
  const id = r.task ? `${r.task.id} ` : ''
  switch (r.state) {
    case 'running':
      return `${id}${r.step ? `(${r.step}) ` : ''}${r.stage || '在做任务'}`
    case 'needs_you':
      return r.todo || `${id}等你回复`
    case 'blocked':
      return `${id}卡住了${r.stage ? `：${r.stage}` : ''}`
    case 'done_recently':
      return `${id}做完了 ✓`
    case 'offline':
      if (r.stale) return `${id}没动静了，可能已停止`
      return '电脑睡着了，runner 没在线'
    default:
      return r.paused ? 'runner 已暂停' : '空闲，等新任务'
  }
}
