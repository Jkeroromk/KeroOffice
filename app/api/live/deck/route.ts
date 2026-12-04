import { NextRequest, NextResponse } from 'next/server'
import { verifyDeckSignature } from '@/lib/mail/signature'
import { ownerId } from '@/lib/mail/owner'
import { buildLive } from '@/lib/live/data'
import { runnerLine } from '@/lib/live/runner'
import { TEAMS, type LiveTeam } from '@/lib/live/teams'

// GET /api/live/deck — what the KeroDeck Stream Deck plugin draws: one key per
// animal (mood + one line) and the runner. Signed like /api/live/runner (empty
// body). Read-only, and only short lines: no mail bodies leave the office here.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type DeckMood = 'working' | 'waiting' | 'done' | 'idle' | 'sleeping' | 'error'

// Same rule as the office scene (components/live/Live.tsx): open tasks = working, anything pending = "!".
function mood(t: LiveTeam): DeckMood {
  if (t.state === 'working' || (t.openTasks ?? 0) > 0) return t.pending.length ? 'waiting' : 'working'
  if (t.pending.length || t.state === 'alert') return 'waiting'
  if (t.state === 'sleeping' || t.state === 'planned') return 'sleeping'
  return 'idle'
}

export async function GET(req: NextRequest) {
  if (!verifyDeckSignature(req.headers, '')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const owner = ownerId()
  if (!owner) return NextResponse.json({ error: 'ALLOWED_USER_ID not set' }, { status: 503 })
  const live = await buildLive(owner)
  const r = live.runner
  return NextResponse.json({
    at: live.at,
    weather: live.weather,
    weatherWhy: live.weatherWhy,
    teams: live.teams.map((t) => {
      const def = TEAMS.find((d) => d.id === t.id)!
      return { id: t.id, char: def.char, animal: def.animal, name: def.name, mood: mood(t), line: t.bubble.slice(0, 60), pending: t.pending.length, openTasks: t.openTasks ?? 0 }
    }),
    runner: r
      ? { state: r.state, paused: r.paused, task: r.task, step: r.step, line: runnerLine(r), link: r.links.issue ?? r.links.report ?? null, received: r.received, stale: !!r.stale }
      : null,
  })
}
