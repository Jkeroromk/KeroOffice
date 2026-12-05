import { NextRequest, NextResponse, after } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { parsePeriod, report } from '@/lib/revenue/report'
import { syncIfStale } from '@/lib/revenue/sync'

// GET /api/revenue?period=month|quarter|year&anchor=YYYY-MM — the 收入看板 page's data.
// Owner only. Reads the stored copy; if it is over an hour old, a sync runs after the answer.

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  if (!(await requireOwner())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { period, anchor } = parsePeriod(req.nextUrl.searchParams.get('period'), req.nextUrl.searchParams.get('anchor'))
  const data = await report(period, anchor)
  after(() => syncIfStale().catch(() => {}))
  return NextResponse.json(data, { headers: { 'cache-control': 'no-store' } })
}
