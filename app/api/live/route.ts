import { NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { buildLive } from '@/lib/live/data'

// GET /api/live — everything Kero Office draws (lib/live/data.ts). Owner only.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await buildLive(userId))
}
