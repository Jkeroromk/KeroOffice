import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { projectMap, seenProjects, setProjectTeam } from '@/lib/live/projects'

// 设置 → 项目归谁 (lib/live/projects.ts): which animal looks after which claude.ai project. Behind Clerk.
//   GET                       { map, seen }  the signed-in user's map (defaults included) and projects Claude reported from lately
//   PUT { project, team }     { map }        put one project in a room

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const [map, seen] = await Promise.all([projectMap(userId), seenProjects(userId)])
  return NextResponse.json({ map, seen }, { headers: { 'cache-control': 'no-store' } })
}

export async function PUT(req: NextRequest) {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return NextResponse.json({ error: 'JSON only' }, { status: 415 })
  const body = await req.json().catch(() => null)
  if (typeof body?.project !== 'string' || typeof body?.team !== 'string') return NextResponse.json({ error: 'project and team required' }, { status: 400 })
  return NextResponse.json({ map: await setProjectTeam(userId, body.project, body.team as any) })
}
