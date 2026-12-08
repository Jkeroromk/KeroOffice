import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { MUSE_LABELS } from '@/lib/mail/muse'

const RESERVED = new Set<string>([...MUSE_LABELS, '需要处理', '已处理', 'archived'])

// PATCH  /api/mail/categories/:id { name?, prompt? } — rename (the label moves with it on every message) and/or
//        change the sentence (the page then calls …/apply with resort: true to sort recent mail again).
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

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const cat = await db.mailCategory.findFirst({ where: { id: p.id, userId } })
  if (!cat) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  let body: { name?: unknown; prompt?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : cat.name
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : cat.prompt
  if (!name || name.length > 20) return NextResponse.json({ error: '名字要 1–20 个字' }, { status: 400 })
  if (name !== cat.name && RESERVED.has(name)) return NextResponse.json({ error: '这个名字是内置分类，换一个' }, { status: 400 })
  if (prompt.length < 4 || prompt.length > 300) return NextResponse.json({ error: '描述要 4–300 个字' }, { status: 400 })
  if (name !== cat.name && (await db.mailCategory.findUnique({ where: { userId_name: { userId, name } } }))) {
    return NextResponse.json({ error: '已经有同名的分类了' }, { status: 409 })
  }

  let relabelled = 0
  if (name !== cat.name) {
    // the label is the name: move it on every message that carries it
    const tagged = await db.mailMessage.findMany({ where: { account: { userId }, labels: { has: cat.name } }, select: { id: true, labels: true } })
    for (const m of tagged) {
      const next = Array.from(new Set(m.labels.map((l) => (l === cat.name ? name : l))))
      await db.mailMessage.update({ where: { id: m.id }, data: { labels: { set: next } } })
    }
    relabelled = tagged.length
  }
  const saved = await db.mailCategory.update({ where: { id: cat.id }, data: { name, prompt } })
  return NextResponse.json({ id: saved.id, name: saved.name, prompt: saved.prompt, relabelled, promptChanged: prompt !== cat.prompt })
}
