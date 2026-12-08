import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { parseChange, saveChange } from '@/lib/school/classes'

// A one-day change to the signed-in user's 课表 (lib/school/classes.ts).
//   POST { kind: "cancel", classId, date }                          停这一次
//   POST { kind: "move", classId, date, start?, end?, location? }   改这一次
//   POST { kind: "extra", date, title, start, end, location? }      加一节课
// A class has at most one change per date; a new one replaces the old.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return NextResponse.json({ error: 'JSON only' }, { status: 415 })
  const input = parseChange(await req.json().catch(() => null))
  if ('error' in input) return NextResponse.json(input, { status: 400 })
  const out = await saveChange(userId, input)
  if ('error' in out) return NextResponse.json(out, { status: 404 })
  return NextResponse.json({ change: out })
}
