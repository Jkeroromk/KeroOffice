import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'

// DELETE /api/mail/categories/:id — removes the category and its label from every message. Owner only.

export const runtime = 'nodejs'
export const maxDuration = 60

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const cat = await db.mailCategory.findFirst({ where: { id: p.id, userId } })
  if (!cat) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const tagged = await db.mailMessage.findMany({
    where: { account: { userId }, labels: { has: cat.name } },
    select: { id: true, labels: true },
  })
  for (const m of tagged) {
    await db.mailMessage.update({ where: { id: m.id }, data: { labels: { set: m.labels.filter((l) => l !== cat.name) } } })
  }
  await db.mailCategory.delete({ where: { id: cat.id } })
  return NextResponse.json({ ok: true, untagged: tagged.length })
}
