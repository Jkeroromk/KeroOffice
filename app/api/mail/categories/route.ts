import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { MUSE_LABELS } from '@/lib/mail/muse'

// Jason's own categories, each defined by one sentence the mail AI follows.
// GET  /api/mail/categories              → [{ id, name, prompt, count }]
// POST /api/mail/categories { name, prompt }
// Owner only.

export const runtime = 'nodejs'

const RESERVED = new Set<string>([...MUSE_LABELS, '需要处理', '已处理', 'archived'])
const MAX = 12

export async function GET() {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json({ categories: await listCategories(userId) })
}

async function listCategories(userId: string) {
  const cats = await db.mailCategory.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })
  const since = new Date(Date.now() - 30 * 86_400_000)
  return Promise.all(
    cats.map(async (c) => ({
      id: c.id,
      name: c.name,
      prompt: c.prompt,
      unread: await db.mailMessage.count({
        where: { account: { userId }, folder: 'inbox', trashedAt: null, labels: { has: c.name }, readAt: null, receivedAt: { gte: since } },
      }),
    })),
  )
}

export async function POST(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  let body: { name?: unknown; prompt?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : ''
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!name || name.length > 20) return NextResponse.json({ error: '名字要 1–20 个字' }, { status: 400 })
  if (RESERVED.has(name)) return NextResponse.json({ error: '这个名字是内置分类，换一个' }, { status: 400 })
  if (prompt.length < 4 || prompt.length > 300) return NextResponse.json({ error: '描述要 4–300 个字' }, { status: 400 })
  if ((await db.mailCategory.count({ where: { userId } })) >= MAX) {
    return NextResponse.json({ error: `最多 ${MAX} 个自定义分类` }, { status: 400 })
  }
  const exists = await db.mailCategory.findUnique({ where: { userId_name: { userId, name } } })
  if (exists) return NextResponse.json({ error: '已经有同名的分类了' }, { status: 409 })
  const cat = await db.mailCategory.create({ data: { userId, name, prompt } })
  return NextResponse.json({ id: cat.id, name: cat.name, prompt: cat.prompt, unread: 0 })
}
