import { db } from '@/lib/db'
import { mine } from '@/lib/live/scope'
import { TEAMS, type TeamId } from '@/lib/live/teams'
import { recentActivity } from '@/lib/live/activity'

/**
 * Which animal looks after which claude.ai project (or repository), per user: 设置 → 连接 Claude → 项目归谁.
 *
 * The Claude Code hooks (claude-plugin/) report the project they run in and send `auto: true` when they had no room
 * of their own for it; for those events the office picks the room here. So one setup on the cloud environment covers
 * every project, and moving a project to another animal is a click in the office, not a file on each machine.
 *
 * Stored as one AgentAction row per user (action "projmap", detail JSON { "<project>": "<team>" }) so preview
 * deploys, which never change the schema, can use it. Names match without regard to case, spaces, "-" or "_".
 */

export const PROJMAP_ACTION = 'projmap'

/** Until the user changes them (Jason's projects; anything else goes to 阿木 · 项目). */
export const DEFAULT_PROJECTS: Record<string, TeamId> = {
  'Jkeroro Studio': 'biz',
  '美术工坊': 'art',
  '技术组': 'ops',
  'Kero Lock': 'lock',
}
export const DEFAULT_TEAM: TeamId = 'dev'

const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '')
const isTeam = (t: unknown): t is TeamId => TEAMS.some((x) => x.id === t)

async function row(userId: string) {
  return db.agentAction.findFirst({ where: { ...mine(userId), action: PROJMAP_ACTION }, orderBy: { createdAt: 'desc' } })
}

/** The user's map: their own choices over the defaults. */
export async function projectMap(userId: string): Promise<Record<string, TeamId>> {
  const r = await row(userId)
  let own: Record<string, unknown> = {}
  try {
    own = JSON.parse(r?.detail ?? '{}')
  } catch {}
  const out: Record<string, TeamId> = { ...DEFAULT_PROJECTS }
  for (const [k, v] of Object.entries(own)) {
    // a choice for a default name replaces it under the user's spelling; null = the user took it off the list
    for (const d of Object.keys(out)) if (norm(d) === norm(k)) delete out[d]
    if (isTeam(v)) out[k.slice(0, 40)] = v
  }
  return out
}

async function saveOwn(userId: string, change: (own: Record<string, TeamId | null>) => void) {
  const r = await row(userId)
  let own: Record<string, TeamId | null> = {}
  try {
    own = JSON.parse(r?.detail ?? '{}')
  } catch {}
  change(own)
  const detail = JSON.stringify(own)
  if (r) await db.agentAction.update({ where: { id: r.id }, data: { detail } })
  else await db.agentAction.create({ data: { userId, agent: 'boss', action: PROJMAP_ACTION, target: 'map', detail } })
}

/** Takes a project off the user's list (a default one too). Its threads go to 阿木 until it is added again. */
export async function removeProject(userId: string, project: string): Promise<Record<string, TeamId>> {
  const name = project.trim().slice(0, 40)
  if (name) await saveOwn(userId, (own) => {
    for (const k of Object.keys(own)) if (norm(k) === norm(name)) delete own[k]
    own[name] = null
  })
  return projectMap(userId)
}

/** Projects the user took off the list: 设置 leaves them out even when a thread reports from one again. */
export async function hiddenProjects(userId: string): Promise<string[]> {
  const r = await row(userId)
  try {
    return Object.entries(JSON.parse(r?.detail ?? '{}')).filter(([, v]) => v === null).map(([k]) => k)
  } catch {
    return []
  }
}

export const sameProject = (a: string, b: string) => norm(a) === norm(b)

export function teamFor(map: Record<string, TeamId>, project: string | undefined): TeamId | undefined {
  if (!project) return undefined
  const k = Object.keys(map).find((x) => norm(x) === norm(project))
  return k ? map[k] : undefined
}

/** Sets one project's animal (a TeamId) for this user. */
export async function setProjectTeam(userId: string, project: string, team: TeamId): Promise<Record<string, TeamId>> {
  const name = project.trim().slice(0, 40)
  if (!name || !isTeam(team)) return projectMap(userId)
  await saveOwn(userId, (own) => {
    for (const k of Object.keys(own)) if (norm(k) === norm(name)) delete own[k]
    own[name] = team
  })
  return projectMap(userId)
}

/**
 * What the hooks reported lately: the claude.ai projects cloud threads ran in (newest first), so 设置 can list them
 * before the user has mapped any, and when the cloud and the computer were last heard from (设置's 已连上).
 * Sessions on the computer are not claude.ai projects, so their folders never join the list.
 */
export async function hookActivity(userId: string): Promise<{ seen: string[]; heard: { cloud: string | null; pc: string | null } }> {
  const rows = await recentActivity(userId, 14 * 86_400_000, 500)
  const seen: string[] = []
  const heard: { cloud: string | null; pc: string | null } = { cloud: null, pc: null }
  for (const r of rows) {
    if (r.via && !heard[r.via]) heard[r.via] = r.at.toISOString()
    if (r.via === 'cloud' && r.project && !seen.some((p) => norm(p) === norm(r.project!))) seen.push(r.project)
  }
  return { seen: seen.slice(0, 30), heard }
}
