import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { applyCategory, mailAi } from '@/lib/mail/muse'

// POST /api/mail/categories/:id/apply  { before?: ISO date, resort?: true }
// Sorts recent mail (last 30 days) into a new category, a few batches per call;
// the page calls again with `next` until it is null. New mail is sorted as it
// arrives. Owner only.

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const cat = await db.mailCategory.findFirst({ where: { id: p.id, userId } })
  if (!cat) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!mailAi()) return NextResponse.json({ error: 'not-configured' }, { status: 501 })
  let before: Date | null = null
  // resort: the sentence was edited, so messages that no longer fit lose the label too
  let resort = false
  try {
    const body = await req.json()
    const b = body?.before
    if (typeof b === 'string' && !Number.isNaN(Date.parse(b))) before = new Date(b)
    resort = body?.resort === true
  } catch {}
  try {
    // Workers AI answers more slowly: fewer batches per call keeps it inside 60 s.
    const out = await applyCategory(userId, cat, before, mailAi() === 'workers' ? 2 : 3, resort)
    return NextResponse.json(out)
  } catch (err) {
    console.error('[categories] apply failed', err)
    return NextResponse.json({ error: 'AI 这次没跑完，等一下再试' }, { status: 502 })
  }
}
