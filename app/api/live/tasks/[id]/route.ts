import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { deleteTask, getTask, runTask, setTask } from '@/lib/live/tasks'

// One task. Owner only.
//   PATCH  { status: "done" }   Jason ticks off a task the animal could not do itself
//   PATCH  { retry: true }      run it again
//   DELETE                      remove it

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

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
    await setTask(task.id, 'working', task.text)
    return NextResponse.json({ task: await runTask(userId, task.id, task.team, task.text) })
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
