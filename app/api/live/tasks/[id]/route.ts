import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { deleteTask, getTask, setTask } from '@/lib/live/tasks'
import { queueForEngine } from '@/lib/live/engine'

// One of the signed-in user's tasks; another user's id is "Not found".
//   PATCH  { status: "done" }   Jason ticks off a task the animal could not do itself
//   PATCH  { retry: true }      queue it for Jason's Claude again
//   DELETE                      remove it

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const p = await params
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const task = await getTask(userId, p.id)
  if (!task) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  if (body?.retry === true) {
    const queued = await queueForEngine(userId, task)
    return queued ? NextResponse.json({ task: queued }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  if (body?.status === 'done') {
    const done = await setTask(userId, task.id, 'done', task.text, task.reply, task.model)
    return done ? NextResponse.json({ task: done }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const p = await params
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return (await deleteTask(userId, p.id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}
