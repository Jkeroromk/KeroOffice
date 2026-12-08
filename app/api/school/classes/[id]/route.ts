import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { deleteClass, parseClass, updateClass } from '@/lib/school/classes'

// One of the signed-in user's classes; another user's id is "Not found".
//   PUT  { title, location?, weekdays, start, end, from?, until? }   change it (every week from now on)
//   DELETE                                                          remove it and its one-day changes

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

export async function PUT(req: NextRequest, { params }: Ctx) {
  const { id } = await params
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return NextResponse.json({ error: 'JSON only' }, { status: 415 })
  const input = parseClass(await req.json().catch(() => null))
  if ('error' in input) return NextResponse.json(input, { status: 400 })
  const out = await updateClass(userId, id, input)
  return out ? NextResponse.json({ class: out }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const { id } = await params
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return (await deleteClass(userId, id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}
