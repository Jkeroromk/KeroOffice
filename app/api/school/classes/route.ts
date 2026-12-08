import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { createClass, listClasses, parseClass } from '@/lib/school/classes'

// The signed-in user's own 课表 (lib/school/classes.ts).
//   GET                 { classes }   every weekly class
//   POST { title, location?, weekdays, start, end, from?, until? }   { class }   add one

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json({ classes: await listClasses(userId) }, { headers: { 'cache-control': 'private, no-store' } })
}

export async function POST(req: NextRequest) {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return NextResponse.json({ error: 'JSON only' }, { status: 415 })
  const input = parseClass(await req.json().catch(() => null))
  if ('error' in input) return NextResponse.json(input, { status: 400 })
  const out = await createClass(userId, input)
  if ('error' in out) return NextResponse.json(out, { status: 409 })
  return NextResponse.json({ class: out })
}
