import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { type Patch, applyPatch, parsePatch } from '@/lib/mail/patch'

// PATCH /api/mail/messages/:id  { read?, starred?, trash?, archive?, done? }
// done: take it off 需要处理 (labelled 已处理 instead); done: false puts it back. Kero Office-only.
// Updates Kero Office at once and queues the same change for mail-sync to write back
// to Gmail / Yahoo, so both sides stay in step. Owner only.


export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const message = await db.mailMessage.findFirst({
    where: { id: p.id, account: { userId } },
    include: { account: { select: { id: true, kind: true, address: true } }, drafts: true },
  })
  if (!message) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json(message)
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let patch: Patch | null
  try {
    patch = parsePatch(await req.json())
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  if (!patch) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })

  const changed = await applyPatch(userId, [p.id], patch)
  if (!changed) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
