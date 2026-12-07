import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { buildLive } from '@/lib/live/data'

// GET /api/live — everything Kero Office draws for the signed-in user (lib/live/data.ts); only their own data.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await buildLive(userId))
}
