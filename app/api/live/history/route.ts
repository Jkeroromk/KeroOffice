import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { feedOf, recentActivity } from '@/lib/live/activity'
import { TEAMS, type TeamId } from '@/lib/live/teams'

// GET /api/live/history?team=school — everything one room did in the last 14 days (what activity.ts keeps), for its
// 全部记录 page. The room panel itself shows only the newest 3 (Jason 12-09: the small window was too busy).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const DAYS = 14

export async function GET(req: Request) {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const team = new URL(req.url).searchParams.get('team') as TeamId | null
  if (!team || !TEAMS.some((t) => t.id === team)) return NextResponse.json({ error: 'team?' }, { status: 400 })
  const rows = await recentActivity(userId, DAYS * 86_400_000, 1000, team).catch(() => [])
  return NextResponse.json({ days: DAYS, feed: feedOf(team, rows, Date.now(), 600) })
}
