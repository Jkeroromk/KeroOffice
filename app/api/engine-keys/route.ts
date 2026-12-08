import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { createEngineKey, listEngineKeys } from '@/lib/live/engine-key'
import { engineOnline } from '@/lib/live/engine'

// The signed-in user's own Kero Engine keys (lib/live/engine-key.ts). Behind Clerk (not a public route).
//   GET                    { keys, online }   their live keys (never a token) and whether their engine is on
//   POST { name?, scope? }  { token, key }    a new key; the token is in this response and nowhere else.
//                                             scope "events": a key that may only post 动态 lines (claude.ai projects)
//                                             scope "home": a key that may only read the class-schedule feed (Home Assistant)

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const [keys, online] = await Promise.all([listEngineKeys(userId), engineOnline(userId).catch(() => false)])
  return NextResponse.json({ keys, online }, { headers: { 'cache-control': 'no-store' } })
}

export async function POST(req: NextRequest) {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // JSON only: a form posted from another site cannot make a key
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return NextResponse.json({ error: 'JSON only' }, { status: 415 })
  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const out = await createEngineKey(userId, typeof body?.name === 'string' ? body.name : undefined, body?.scope === 'events' || body?.scope === 'home' ? body.scope : 'engine')
  if ('error' in out) return NextResponse.json(out, { status: 409 })
  return NextResponse.json(out, { headers: { 'cache-control': 'no-store' } })
}
