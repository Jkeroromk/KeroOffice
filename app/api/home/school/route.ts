import { NextResponse } from 'next/server'
import { bearerToken, userForEngineToken } from '@/lib/live/engine-key'
import { homeSchool } from '@/lib/school/home-school'

// GET /api/home/school?key=kerohome_…  — 豆豆 asks 墨白, for the user's Home Assistant (Luna): today's and tomorrow's
// classes and what is due on Canvas this week. "Luna，明天几点上课 / 这周有什么作业" → HA reads `speech` (or Luna answers
// from the lists). Guarded like /api/home/progress: only a live home key, only that key's own user. Canvas: owner only.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const token = bearerToken(req.headers) || (new URL(req.url).searchParams.get('key') ?? '').trim()
  const userId = token ? await userForEngineToken(token, ['home']) : null
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await homeSchool(userId), { headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' } })
}
