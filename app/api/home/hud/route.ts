import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { hudSnapshot } from '@/lib/home/luna'

// GET /api/home/hud  — what the Luna HUD (/hud) shows, for the signed-in user: the conversation, Luna's status,
// the home facts and the next class (lib/home/luna.ts). The page polls it every few seconds.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await hudSnapshot(userId), { headers: { 'cache-control': 'private, no-store' } })
}
