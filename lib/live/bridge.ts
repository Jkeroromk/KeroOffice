import { db } from '@/lib/db'
import { notifyOwner } from '@/lib/push'
import { logActivity } from '@/lib/live/activity'

/**
 * Kero-Bridge in the office: every task that is not finished, today's leads, Jason's replies and the pause switch.
 *
 * Kero-Bridge stays the engine (task sheets and reports in git, the runner on Jason's PC). tools/runner/office.py
 * posts a *snapshot* here whenever it changes (POST /api/live/bridge), and polls GET /api/live/bridge/inbox for
 * what Jason wrote in the office. Everything is an AgentAction row, so there is no schema change:
 *
 *   action "bridge"      one row, detail = the latest snapshot (+ what was pushed already)
 *   action "bridge_msg"  one row per reply, target "pending" | "delivered", detail = { tid, text }
 *   action "bridge_cmd"  one row per pause / resume, target "pending" | "delivered", detail = { cmd }
 *
 * The office is never in the runner's way: when it is down, the runner keeps working and GitHub issues still work.
 */

export const BRIDGE_ACTION = 'bridge'
export const MSG_ACTION = 'bridge_msg'
export const CMD_ACTION = 'bridge_cmd'
export const MSG_CHARS = 2000

/**
 * needs_manager (Kero-Bridge task 028): a question for the manager (the chat Claude / the hourly 总管 run), not for
 * Jason. Shown calmly as 总管处理中: no push, no badge, no reply box. Jason is only pushed for needs_jason; done and
 * blocked go into the manager's digest instead.
 */
export type BridgeStatus = 'open' | 'in_progress' | 'needs_manager' | 'needs_jason' | 'blocked' | 'done' | 'dropped'
const STATUSES: BridgeStatus[] = ['open', 'in_progress', 'needs_manager', 'needs_jason', 'blocked', 'done', 'dropped']
/** a task that changes into one of these sends one push */
export const PUSH_ON: BridgeStatus[] = ['needs_jason']

export type BridgeLinks = { issue?: string; pr?: string; preview?: string; report?: string }

export type BridgeTask = {
  id: string
  title: string
  status: BridgeStatus
  updated: string
  /** needs_jason / needs_manager: the question; otherwise the first sentence of the summary */
  lead: string
  /** the other "还要你决定" questions */
  questions: string[]
  /** the last few `HH:MM — stage` lines */
  progress: string[]
  /** the report's summary, at most 3 lines */
  summary: string[]
  links: BridgeLinks
}

export type LeadRow = { cells: string[]; links: { text: string; url: string }[] }
export type Leads = { date: string; headline: string; picks: string[]; header: string[]; rows: LeadRow[] }

export type BridgeSnapshot = {
  tasks: BridgeTask[]
  leads: Leads | null
  /** when the manager last wrote its digest (newest Kero-Bridge digest/ file), ISO; absent from older runners */
  digest?: string
  /** when the PC built it (its own clock) */
  updated: string
  /** when the office received it */
  received: string
}

export type BridgeMsg = { id: string; tid: string; text: string; delivered: boolean; at: string }

// ── cleaning what the PC posts ─────────────────────────────

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : '')
const strs = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : [])
const url = (v: unknown) => {
  const s = str(v, 400)
  return /^https:\/\/[\w.-]+\.[a-z]{2,}(\/|$)/i.test(s) ? s : undefined
}
const ID = /^\d{3,4}$/

function cleanTask(t: any): BridgeTask | null {
  if (!t || typeof t !== 'object' || !ID.test(String(t.id ?? '')) || !STATUSES.includes(t.status)) return null
  const l = t.links && typeof t.links === 'object' ? t.links : {}
  return {
    id: String(t.id),
    title: str(t.title, 160),
    status: t.status,
    updated: str(t.updated, 20),
    lead: str(t.lead, 400),
    questions: strs(t.questions, 6, 300),
    progress: strs(t.progress, 6, 240),
    summary: strs(t.summary, 3, 400),
    links: { issue: url(l.issue), pr: url(l.pr), preview: url(l.preview), report: url(l.report) },
  }
}

function cleanLeads(v: any): Leads | null {
  if (!v || typeof v !== 'object' || !/^\d{4}-\d{2}-\d{2}$/.test(String(v.date ?? ''))) return null
  const rows: LeadRow[] = (Array.isArray(v.rows) ? v.rows : []).slice(0, 30).map((r: any) => ({
    cells: strs(r?.cells, 12, 500),
    links: (Array.isArray(r?.links) ? r.links : [])
      .slice(0, 6)
      .map((x: any) => ({ text: str(x?.text, 60), url: url(x?.url) }))
      .filter((x: { url?: string }) => x.url) as { text: string; url: string }[],
  }))
  return { date: String(v.date), headline: str(v.headline, 300), picks: strs(v.picks, 5, 500), header: strs(v.header, 12, 60), rows }
}

/** The snapshot as posted by office.py, keeping only what the office shows. Null if it is not one. */
export function cleanSnapshot(body: any): Omit<BridgeSnapshot, 'received'> | null {
  if (!body || typeof body !== 'object' || body.kind !== 'bridge' || !Array.isArray(body.tasks)) return null
  const tasks = body.tasks.slice(0, 60).map(cleanTask).filter(Boolean) as BridgeTask[]
  const digest = str(body.digest, 40)
  return { tasks, leads: cleanLeads(body.leads), ...(digest && !Number.isNaN(Date.parse(digest)) ? { digest } : {}), updated: str(body.updated, 40) || new Date().toISOString() }
}

// ── storing it, and the pushes it triggers ─────────────────

type Stored = BridgeSnapshot & { pushedLeads?: string }

async function readStored(): Promise<{ id: string; s: Stored } | null> {
  const row = await db.agentAction.findFirst({ where: { action: BRIDGE_ACTION }, select: { id: true, detail: true } })
  if (!row?.detail) return row ? { id: row.id, s: null as unknown as Stored } : null
  try {
    return { id: row.id, s: JSON.parse(row.detail) as Stored }
  } catch {
    return { id: row.id, s: null as unknown as Stored }
  }
}

const VERB: Partial<Record<BridgeStatus, string>> = { needs_jason: '等你决定', blocked: '卡住了', done: '做完了' }

/** What changed since the last snapshot and is worth a push. The very first snapshot pushes nothing. */
export function pushesFor(prev: Stored | null, next: Omit<BridgeSnapshot, 'received'>): { title: string; body: string; url: string; tag: string }[] {
  if (!prev || !Array.isArray(prev.tasks)) return []
  const before = new Map(prev.tasks.map((t) => [t.id, t.status]))
  const out = []
  for (const t of next.tasks) {
    if (!PUSH_ON.includes(t.status) || before.get(t.id) === t.status) continue
    // a done task we never saw running (e.g. the snapshot list rolled over) is not news
    if (t.status === 'done' && !before.has(t.id)) continue
    out.push({
      title: `[${t.id}] ${t.title}`.slice(0, 110) + ` — ${VERB[t.status]}`,
      body: (t.lead || t.summary[0] || '').slice(0, 300) || (t.status === 'needs_jason' ? '在 Kero Office 里回复就行' : ''),
      url: `/live?bridge=${t.id}`,
      tag: `bridge-${t.id}`,
    })
  }
  if (next.leads && next.leads.date !== prev.pushedLeads && next.leads.date !== prev.leads?.date && next.leads.rows.length) {
    out.push({ title: `今日线索 ${next.leads.rows.length} 条`, body: next.leads.headline.replace(/\*\*/g, '').slice(0, 300), url: '/live?bridge=leads', tag: 'bridge-leads' })
  }
  return out
}

export async function saveSnapshot(next: Omit<BridgeSnapshot, 'received'>): Promise<{ pushed: number }> {
  const prev = await readStored()
  const pushes = pushesFor(prev?.s ?? null, next)
  const pushedLeads = pushes.some((p) => p.tag === 'bridge-leads') ? next.leads?.date : prev?.s?.pushedLeads ?? next.leads?.date
  const detail = JSON.stringify({ ...next, received: new Date().toISOString(), pushedLeads } satisfies Stored)
  if (prev) await db.agentAction.update({ where: { id: prev.id }, data: { target: String(next.tasks.length), detail } })
  else await db.agentAction.create({ data: { agent: 'dev', action: BRIDGE_ACTION, target: String(next.tasks.length), detail } })
  for (const p of pushes) await notifyOwner(p, 'dev')
  await bridgeEvents(prev?.s ?? null, next)
  return { pushed: pushes.length }
}

export async function getSnapshot(): Promise<BridgeSnapshot | null> {
  const row = await readStored()
  if (!row?.s) return null
  const { pushedLeads: _, ...s } = row.s
  return s
}

// ── Jason → the PC: replies and pause / resume ──────────────

const SELECT = { id: true, target: true, detail: true, createdAt: true } as const

function toMsg(r: { id: string; target: string | null; detail: string | null; createdAt: Date }): BridgeMsg | null {
  try {
    const j = JSON.parse(r.detail ?? '{}')
    if (!ID.test(String(j.tid ?? '')) || typeof j.text !== 'string') return null
    return { id: r.id, tid: String(j.tid), text: j.text, delivered: r.target === 'delivered', at: r.createdAt.toISOString() }
  } catch {
    return null
  }
}

/** Jason's reply to one task. Only a task that is running or waiting for him takes replies. */
export async function addMessage(tid: string, text: string): Promise<BridgeMsg | { error: string }> {
  const snap = await getSnapshot()
  const task = snap?.tasks.find((t) => t.id === tid)
  if (!task) return { error: '找不到这个任务' }
  if (task.status !== 'needs_jason' && task.status !== 'in_progress') return { error: '只有在跑或等你回复的任务能留言' }
  const r = await db.agentAction.create({
    data: { agent: 'dev', action: MSG_ACTION, target: 'pending', detail: JSON.stringify({ tid, text }) },
    select: SELECT,
  })
  return toMsg(r)!
}

export async function recentMessages(take = 40): Promise<BridgeMsg[]> {
  const rows = await db.agentAction.findMany({ where: { action: MSG_ACTION }, orderBy: { createdAt: 'desc' }, take, select: SELECT })
  return rows.map(toMsg).filter(Boolean) as BridgeMsg[]
}

export type BridgeCmd = { id: string; cmd: 'pause' | 'resume'; at: string }

export async function addCommand(cmd: 'pause' | 'resume'): Promise<BridgeCmd> {
  // only the newest switch counts: an older one that never reached the PC is dropped
  await db.agentAction.updateMany({ where: { action: CMD_ACTION, target: 'pending' }, data: { target: 'superseded' } })
  const r = await db.agentAction.create({ data: { agent: 'dev', action: CMD_ACTION, target: 'pending', detail: JSON.stringify({ cmd }) }, select: SELECT })
  return { id: r.id, cmd, at: r.createdAt.toISOString() }
}

export async function pendingCommand(): Promise<BridgeCmd | null> {
  const r = await db.agentAction.findFirst({ where: { action: CMD_ACTION, target: 'pending' }, orderBy: { createdAt: 'desc' }, select: SELECT })
  if (!r) return null
  try {
    const cmd = JSON.parse(r.detail ?? '{}').cmd
    return cmd === 'pause' || cmd === 'resume' ? { id: r.id, cmd, at: r.createdAt.toISOString() } : null
  } catch {
    return null
  }
}

/** What the PC has not picked up yet (GET /api/live/bridge/inbox). */
export async function inbox(): Promise<{ messages: BridgeMsg[]; command: BridgeCmd | null }> {
  const rows = await db.agentAction.findMany({ where: { action: MSG_ACTION, target: 'pending' }, orderBy: { createdAt: 'asc' }, take: 50, select: SELECT })
  return { messages: rows.map(toMsg).filter(Boolean) as BridgeMsg[], command: await pendingCommand() }
}

/** The PC wrote these to its inbox / applied the switch (POST /api/live/bridge/ack). */
export async function ack(ids: string[]): Promise<number> {
  const clean = ids.filter((x) => typeof x === 'string' && /^[\w-]{6,40}$/.test(x)).slice(0, 100)
  if (!clean.length) return 0
  const out = await db.agentAction.updateMany({ where: { id: { in: clean }, action: { in: [MSG_ACTION, CMD_ACTION] }, target: 'pending' }, data: { target: 'delivered' } })
  return out.count
}

/**
 * Real events from what changed on the task board (lib/live/activity.ts): a task done, a question for Jason, a task
 * stuck, a question handed up to the manager (阿木 → 小橘), the manager's hourly pass, and today's leads (波波).
 * The very first snapshot logs nothing, like pushesFor.
 */
async function bridgeEvents(prev: Stored | null, next: Omit<BridgeSnapshot, 'received'>): Promise<void> {
  if (!prev || !Array.isArray(prev.tasks)) return
  const before = new Map(prev.tasks.map((t) => [t.id, t.status]))
  for (const t of next.tasks) {
    const was = before.get(t.id)
    if (was === t.status) continue
    const name = `[${t.id}] ${t.title}`
    const lead = t.lead ? `：${t.lead}` : ''
    if (t.status === 'done' && was) await logActivity('dev', 'done', `做完了 ${name}`)
    else if (t.status === 'needs_jason') await logActivity('dev', 'needs_you', `${name} 要你决定${lead}`)
    else if (t.status === 'blocked') await logActivity('dev', 'blocked', `${name} 卡住了${lead}`)
    else if (t.status === 'needs_manager') await logActivity('dev', 'handoff', `${name} 问总管${lead}`, { to: 'boss' })
    else if (was === 'needs_manager' && (t.status === 'open' || t.status === 'in_progress')) await logActivity('boss', 'done', `答复了阿木：${name}`)
  }
  if (next.digest && next.digest !== prev.digest) await logActivity('boss', 'done', '把任务板巡了一遍')
  if (next.leads && next.leads.date !== prev.leads?.date && next.leads.rows.length) {
    await logActivity('biz', 'done', `找到 ${next.leads.rows.length} 条线索${next.leads.picks[0] ? `，首选 ${next.leads.picks[0].replace(/\*\*/g, '')}` : ''}`)
  }
}
