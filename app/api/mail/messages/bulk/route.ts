import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { applyPatch, markAllRead, parsePatch } from '@/lib/mail/patch'
import { parseFilter } from '@/lib/mail/views'

// POST /api/mail/messages/bulk  { ids: string[], patch: { read?, starred?, trash?, archive?, done? } }
// The same changes as PATCH /api/mail/messages/:id, for many messages at once. Owner only.
// POST /api/mail/messages/bulk  { all: { view, account?, label?, q? }, patch: { read: true } }
// "全部已读" for the list being looked at. Marking as read is the only thing `all` can do.

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  let body: { ids?: unknown; all?: unknown; patch?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  if (body.all && typeof body.all === 'object') {
    const p = parsePatch(body.patch)
    if (!p || p.read !== true || Object.keys(p).length !== 1) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
    const all = body.all as Record<string, unknown>
    const r = await markAllRead(userId, parseFilter((k) => all[k]))
    return NextResponse.json({ ok: true, ...r })
  }
  const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, 500) : []
  const patch = parsePatch(body.patch)
  if (!ids.length || !patch) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const changed = await applyPatch(userId, ids, patch)
  return NextResponse.json({ ok: true, changed })
}
