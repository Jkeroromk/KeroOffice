import { NextRequest, NextResponse } from 'next/server'
import { verifyDeckSignature } from '@/lib/mail/signature'
import { ownerId } from '@/lib/mail/owner'
import { buildLive } from '@/lib/live/data'
import { runnerLine } from '@/lib/live/runner'
import { JUST_DONE_MS } from '@/lib/live/activity'
import { TEAMS, type LiveTeam } from '@/lib/live/teams'

// GET /api/live/deck — what the KeroDeck Stream Deck plugin draws: one key per
// animal (mood + one line) and the runner. Signed like /api/live/runner (empty
// body). Read-only, and only short lines: no mail bodies leave the office here.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type DeckMood = 'working' | 'waiting' | 'done' | 'idle' | 'sleeping' | 'error'

/** How long a 卡住 / 出错 event keeps the animal's key red, unless something newer happened. */
const STUCK_MS = 2 * 3_600_000

/**
 * The key's face, from the same real events the office uses (lib/live/activity.ts via buildLive):
 *   error   = its newest event is 卡住 / 出错 (last 2 h)
 *   waiting = something waits on Jason ("!" in the office)
 *   done    = it finished something in the last few minutes
 *   working = really on it (an event, a task he handed over, or the home runner), never just "has things to do"
 * `since` is when that event happened, so the key can say how long ago.
 */
function deckState(t: LiveTeam, now: number): { mood: DeckMood; line: string; since: string | null } {
  const last = t.feed?.[0]
  const age = last ? now - Date.parse(last.iso) : Infinity
  const since = last ? last.iso : null
  if (last && (last.kind === 'blocked' || last.kind === 'error') && age < STUCK_MS) {
    return { mood: 'error', line: `${last.kind === 'blocked' ? '卡住' : '出错'}：${last.text}`, since }
  }
  if (t.pending.length || t.state === 'alert' || (last?.kind === 'needs_you' && age < STUCK_MS)) {
    return { mood: 'waiting', line: t.bubble, since: last?.kind === 'needs_you' ? since : null }
  }
  if (t.state === 'working') {
    if (last?.kind === 'done' && age < JUST_DONE_MS) return { mood: 'done', line: `做完：${last.text}`, since }
    const fromEvent = last && (last.kind === 'start' || last.kind === 'handoff') && !t.active
    return { mood: 'working', line: t.bubble, since: fromEvent ? since : null }
  }
  if (t.state === 'sleeping' || t.state === 'planned') return { mood: 'sleeping', line: t.bubble, since: null }
  return { mood: 'idle', line: t.bubble, since: null }
}

export async function GET(req: NextRequest) {
  if (!verifyDeckSignature(req.headers, '')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const owner = ownerId()
  if (!owner) return NextResponse.json({ error: 'ALLOWED_USER_ID not set' }, { status: 503 })
  const live = await buildLive(owner)
  const r = live.runner
  const now = Date.now()
  return NextResponse.json({
    at: live.at,
    weather: live.weather,
    weatherWhy: live.weatherWhy,
    teams: live.teams.map((t) => {
      const def = TEAMS.find((d) => d.id === t.id)!
      const d = deckState(t, now)
      return { id: t.id, char: def.char, animal: def.animal, name: def.name, mood: d.mood, line: d.line.slice(0, 60), since: d.since, pending: t.pending.length, openTasks: t.openTasks ?? 0 }
    }),
    runner: r
      ? { state: r.state, paused: r.paused, task: r.task, step: r.step, line: runnerLine(r), link: r.links.issue ?? r.links.report ?? null, received: r.received, stale: !!r.stale }
      : null,
  })
}
