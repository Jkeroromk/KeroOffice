import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { deleteTask, getTask, setTask } from '@/lib/live/tasks'
import { queueForEngine } from '@/lib/live/engine'

// One task. Owner only.
//   PATCH  { status: "done" }   Jason ticks off a task the animal could not do itself
//   PATCH  { retry: true }      queue it for Jason's Claude again
//   DELETE                      remove it

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const task = await getTask(p.id)
  if (!task) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  if (body?.retry === true) {
    return NextResponse.json({ task: await queueForEngine(task) })
  }
  if (body?.status === 'done') return NextResponse.json({ task: await setTask(task.id, 'done', task.text, task.reply, task.model) })
  return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const p = await params
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return (await deleteTask(p.id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}
