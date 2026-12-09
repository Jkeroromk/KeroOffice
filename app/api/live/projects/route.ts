import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { hiddenProjects, hookActivity, projectMap, removeProject, sameProject, setProjectTeam } from '@/lib/live/projects'

// 设置 → 项目归谁 (lib/live/projects.ts): which animal looks after which claude.ai project. Behind Clerk.
//   GET                       { map, seen, heard }  the signed-in user's map (defaults included), claude.ai projects cloud
//                                                   threads reported from lately, and when cloud / computer were last heard
//   PUT { project, team }     { map }        put one project in a room
//   DELETE { project }        { map }        take one project off the list

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const [map, act, hidden] = await Promise.all([projectMap(userId), hookActivity(userId), hiddenProjects(userId)])
  const seen = act.seen.filter((p) => !hidden.some((h) => sameProject(h, p)))
  return NextResponse.json({ map, seen, heard: act.heard }, { headers: { 'cache-control': 'no-store' } })
}

export async function PUT(req: NextRequest) {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return NextResponse.json({ error: 'JSON only' }, { status: 415 })
  const body = await req.json().catch(() => null)
  if (typeof body?.project !== 'string' || typeof body?.team !== 'string') return NextResponse.json({ error: 'project and team required' }, { status: 400 })
  return NextResponse.json({ map: await setProjectTeam(userId, body.project, body.team as any) })
}

export async function DELETE(req: NextRequest) {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return NextResponse.json({ error: 'JSON only' }, { status: 415 })
  const body = await req.json().catch(() => null)
  if (typeof body?.project !== 'string') return NextResponse.json({ error: 'project required' }, { status: 400 })
  return NextResponse.json({ map: await removeProject(userId, body.project) })
}
