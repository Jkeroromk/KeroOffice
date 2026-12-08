import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { deleteChange } from '@/lib/school/classes'

// DELETE: undo one of the signed-in user's one-day changes (恢复原样, or drop a class added for one day).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return (await deleteChange(userId, id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}
