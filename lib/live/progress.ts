import { recentActivity, THREAD_WORKING_MS, WAITING_MS, type ActivityRow } from '@/lib/live/activity'
import { TEAMS, type TeamId } from '@/lib/live/teams'

/**
 * Where every Claude thread stands, for 豆豆 / Luna (the owner's Home Assistant, /api/home/progress): one line per
 * claude.ai project + thread, from the real events the Claude Code hooks send (claude-plugin/).
 *
 *   working  its last word was a start, less than THREAD_WORKING_MS ago
 *   waiting  its last word was "needs you", within WAITING_MS
 *   error    its last word was an error
 *   done     it finished (or went quiet: a start older than THREAD_WORKING_MS counts as gone, so a closed thread
 *            never keeps an animal at its desk)
 */
export type ThreadState = 'working' | 'waiting' | 'error' | 'done'
export type ThreadProgress = { project: string; thread: string; team: TeamId; animal: string; state: ThreadState; text: string; at: string }

const SAY: Record<ThreadState, string> = { working: '在干活', waiting: '等你回复', error: '出错了', done: '做完了' }

function stateOf(r: ActivityRow, now: number): ThreadState {
  const age = now - r.at.getTime()
  if (r.kind === 'start') return age < THREAD_WORKING_MS ? 'working' : 'done'
  if (r.kind === 'needs_you') return age < WAITING_MS ? 'waiting' : 'done'
  if (r.kind === 'error' || r.kind === 'blocked') return 'error'
  return 'done'
}

export async function threadProgress(userId: string, now = Date.now()): Promise<{ threads: ThreadProgress[]; speech: string }> {
  const rows = await recentActivity(userId, 2 * 86_400_000, 500)
  const seen = new Set<string>()
  const threads: ThreadProgress[] = []
  for (const r of rows) {
    if (!r.thread || r.kind === 'handoff') continue
    const k = `${r.project ?? ''}\u0000${r.thread}`
    if (seen.has(k)) continue
    seen.add(k)
    const t = TEAMS.find((x) => x.id === r.team)
    threads.push({ project: r.project ?? '', thread: r.thread, team: r.team, animal: t?.char ?? r.team, state: stateOf(r, now), text: r.text, at: r.at.toISOString() })
  }
  const name = (t: ThreadProgress) => `${t.project ? `${t.project}的` : ''}「${t.thread}」`
  const part = (s: ThreadState, max = 3) => {
    const list = threads.filter((t) => t.state === s)
    if (!list.length) return ''
    const shown = list.slice(0, max).map(name).join('、')
    return `${list.length} 个${SAY[s]}：${shown}${list.length > max ? ' 等' : ''}`
  }
  const today = new Date(now).toDateString()
  const doneToday = threads.filter((t) => t.state === 'done' && new Date(t.at).toDateString() === today).length
  const parts = [part('waiting'), part('working'), part('error')].filter(Boolean)
  const speech = parts.length
    ? `${parts.join('；')}。${doneToday ? `今天做完了 ${doneToday} 个。` : ''}`
    : doneToday
      ? `现在没有线程在跑，今天做完了 ${doneToday} 个。`
      : '现在没有线程在跑。'
  return { threads, speech }
}
