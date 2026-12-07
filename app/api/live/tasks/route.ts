import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { TASK_CHARS, createTask, isTeam, listTasks, runTask } from '@/lib/live/tasks'
import { engineOnline, queueForEngine } from '@/lib/live/engine'

// Tasks Jason hands to one animal (lib/live/tasks.ts). Owner only.
//   GET  /api/live/tasks?team=mail   the newest tasks of one room (or all)
//   POST /api/live/tasks { team, text }   runs the task and returns it with the reply

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_PER_HOUR = 40

export async function GET(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const team = req.nextUrl.searchParams.get('team')
  if (team && !isTeam(team)) return NextResponse.json({ error: 'Unknown team' }, { status: 400 })
  return NextResponse.json({ tasks: await listTasks(team && isTeam(team) ? team : undefined) })
}

export async function POST(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const team = body?.team
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!isTeam(team)) return NextResponse.json({ error: 'Unknown team' }, { status: 400 })
  if (!text) return NextResponse.json({ error: 'Empty task' }, { status: 400 })
  if (text.length > TASK_CHARS) return NextResponse.json({ error: `最多 ${TASK_CHARS} 字` }, { status: 400 })

  const recent = (await listTasks(undefined, MAX_PER_HOUR + 1)).filter((t) => Date.now() - new Date(t.at).getTime() < 3600_000)
  if (recent.length >= MAX_PER_HOUR) return NextResponse.json({ error: '这一小时布置得太多了，歇一会儿' }, { status: 429 })

  const task = await createTask(team, text)
  // Jason's own Claude is online (engine/): queue it there and return at once; the office answers only when it is off
  if (await engineOnline().catch(() => false)) {
    await queueForEngine(task)
    return NextResponse.json({ task, engine: true })
  }
  return NextResponse.json({ task: await runTask(userId, task.id, team, text) })
}
