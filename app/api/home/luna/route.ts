import { NextResponse } from 'next/server'
import { bearerToken, userForEngineToken } from '@/lib/live/engine-key'
import { parsePush, savePush } from '@/lib/home/luna'

// POST /api/home/luna  — Home Assistant (Luna) tells the HUD what was said and how the house is
// (lib/home/luna.ts lists the body). Authorization: Bearer kerohome_…  (the home key from 日程 → 课表 →
// 接上家里的 Luna). Public route (middleware.ts), guarded here: only a live home key, and only for its own user.
// Setup for HA: docs/home/luna-hud.md.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const token = bearerToken(req.headers)
  const userId = token ? await userForEngineToken(token, ['home']) : null
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (Number(req.headers.get('content-length') ?? 0) > 32_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  const input = parsePush(await req.json().catch(() => null))
  if ('error' in input) return NextResponse.json(input, { status: 400 })
  await savePush(userId, input)
  return NextResponse.json({ ok: true })
}
