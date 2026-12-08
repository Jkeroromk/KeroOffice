import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { calendarWeek } from '@/lib/live/calendar'

// GET /api/live/calendar?from=YYYY-MM-DD — one week of the 日程 tab (lib/live/calendar.ts), only the user's own.
// Meetings from the owner's private calendar addresses are read on the server; the addresses never leave it.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const from = new URL(req.url).searchParams.get('from') ?? undefined
  return NextResponse.json(await calendarWeek(userId, from), { headers: { 'cache-control': 'private, no-store' } })
}
