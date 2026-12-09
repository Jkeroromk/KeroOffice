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
    // a choice for a default name replaces it under the user's spelling
    for (const d of Object.keys(out)) if (norm(d) === norm(k)) delete out[d]
    if (isTeam(v)) out[k.slice(0, 40)] = v
  }
  return out
}

export function teamFor(map: Record<string, TeamId>, project: string | undefined): TeamId | undefined {
  if (!project) return undefined
  const k = Object.keys(map).find((x) => norm(x) === norm(project))
  return k ? map[k] : undefined
}

/** Sets one project's animal (a TeamId) for this user. */
export async function setProjectTeam(userId: string, project: string, team: TeamId): Promise<Record<string, TeamId>> {
  const name = project.trim().slice(0, 40)
  if (!name || !isTeam(team)) return projectMap(userId)
  const map = await projectMap(userId)
  for (const k of Object.keys(map)) if (norm(k) === norm(name)) delete map[k]
  map[name] = team
  const r = await row(userId)
  const detail = JSON.stringify(map)
  if (r) await db.agentAction.update({ where: { id: r.id }, data: { detail } })
  else await db.agentAction.create({ data: { userId, agent: 'boss', action: PROJMAP_ACTION, target: 'map', detail } })
  return map
}

/** Projects Claude reported from lately (newest first), so 设置 can list them before the user has mapped any. */
export async function seenProjects(userId: string): Promise<string[]> {
  const rows = await recentActivity(userId, 14 * 86_400_000, 500)
  const out: string[] = []
  for (const r of rows) if (r.project && !out.some((p) => norm(p) === norm(r.project!))) out.push(r.project)
  return out.slice(0, 30)
}
