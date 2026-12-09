import { NextResponse } from 'next/server'
import { bearerToken, userForEngineToken } from '@/lib/live/engine-key'
import { threadProgress } from '@/lib/live/progress'

// GET /api/home/progress?key=kerohome_…  — where every Claude thread stands, for the user's Home Assistant (豆豆 /
// Luna): "Luna，问问豆豆进度" → HA reads `speech` aloud; `threads` has one entry per claude.ai project + thread.
//
// Public route (middleware.ts), guarded here like /api/home/classes.ics: only a live home key ("kerohome_…") opens
// it, and only for that key's own user. Engine and events keys do not. The key may also come as "Authorization: Bearer".

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const token = bearerToken(req.headers) || (new URL(req.url).searchParams.get('key') ?? '').trim()
  const userId = token ? await userForEngineToken(token, ['home']) : null
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await threadProgress(userId), { headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' } })
}
