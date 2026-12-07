import { NextRequest, NextResponse } from 'next/server'
import { verifyEngineSignature } from '@/lib/mail/signature'
import { isReplay } from '@/lib/mail/replay'
import { ownerId } from '@/lib/mail/owner'
import { bearerToken, tokenScope, userForEngineToken } from '@/lib/live/engine-key'
import { claim, engineEvent, finish, finishJob } from '@/lib/live/engine'
import { finishBrief } from '@/lib/brief'

// POST /api/live/engine — a user's Kero Engine (engine/kero-engine.mjs: the animals on their own Claude).
// Public route in middleware.ts; two ways in, checked here:
//   Authorization: Bearer <token>   a user's own engine key (lib/live/engine-key.ts, made on /engine): that user
//   HMAC with KERO_ENGINE_SECRET     the older shared secret (x-kero-source: kero-engine): the owner only
// Every op below only reaches the rows of the user it resolved to (lib/live/scope.ts).
//   { op: "claim", version, host }                     heartbeat + up to 2 queued tasks with what the animal may read
//   { op: "result", id, status: "done"|"waiting"|"failed", reply }
//   { op: "job", id, text }                            Claude's text for a job (kind "brief": the morning brief)
//   { op: "event", team, kind, text, to?, project?, thread? }  one line in an animal's 动态; project/thread: the
//                                                      claude.ai project and thread it came from (one room, many threads)
//   { op: "ping" }                                     only checks the key (kero-engine --check); no heartbeat, claims nothing
// An events key ("keroev_…", for Claude in Jason's claude.ai projects) may only send "event" and "ping".

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > 50_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  const token = bearerToken(req.headers)
  let userId: string | null
  let eventsOnly = false
  if (token) {
    userId = await userForEngineToken(token)
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    eventsOnly = tokenScope(token) === 'events'
  } else {
    if (!verifyEngineSignature(req.headers, raw)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })
    userId = ownerId()
    if (!userId) return NextResponse.json({ error: 'ALLOWED_USER_ID not set' }, { status: 500 })
  }
  let body: any
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
  if (body?.op === 'ping') return NextResponse.json({ ok: true })
  if (eventsOnly && body?.op !== 'event') return NextResponse.json({ error: 'This key may only post events' }, { status: 403 })
  if (body?.op === 'claim') {
    return NextResponse.json({ tasks: await claim(userId, str(body.version, 20) || '?', str(body.host, 60)) })
  }
  if (body?.op === 'result') {
    const status = ['done', 'waiting', 'failed'].includes(body.status) ? body.status : 'failed'
    const task = await finish(userId, str(body.id, 40), status, str(body.reply, 4000))
    return task ? NextResponse.json({ ok: true, status: task.status }) : NextResponse.json({ error: 'Not a claimed task' }, { status: 409 })
  }
  if (body?.op === 'job') {
    const job = await finishJob(userId, str(body.id, 40))
    if (!job) return NextResponse.json({ error: 'Not a claimed job' }, { status: 409 })
    // only the owner has a brief (lib/brief.ts); finishJob already proved the job is this user's
    if (job.kind === 'brief') await finishBrief(job.ref, str(body.text, 4000))
    return NextResponse.json({ ok: true })
  }
  if (body?.op === 'event') {
    const ok = await engineEvent(userId, body.team, body.kind, str(body.text, 200), body.to, { project: str(body.project, 40), thread: str(body.thread, 80) })
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Bad event' }, { status: 400 })
  }
  return NextResponse.json({ error: 'Unknown op' }, { status: 400 })
}
