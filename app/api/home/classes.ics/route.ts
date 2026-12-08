import { NextResponse } from 'next/server'
import { bearerToken, userForEngineToken } from '@/lib/live/engine-key'
import { TZ, addDays, classesIcs, meetingsBetween, todayKey } from '@/lib/school/classes'

// GET /api/home/classes.ics?key=kerohome_…  — a user's 课表 as a calendar feed, for their Home Assistant (豆豆 /
// Luna): HA → 设置 → 设备与服务 → 添加集成 → Remote Calendar, with this address. HA then has a calendar entity
// that the morning briefing reads and a calendar trigger (offset −1:00) can wake the user before the first class.
//
// Public route (middleware.ts), guarded here: only a live home key ("kerohome_…", made in the 课表 sheet; its
// SHA-256 is stored, lib/live/engine-key.ts) opens it, and only for that key's own user. An engine or events key
// does not. The key may also come as "Authorization: Bearer". From 7 days ago to 120 days ahead; canceled
// meetings are left out, moved ones carry their new time and room.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const token = bearerToken(req.headers) || (new URL(req.url).searchParams.get('key') ?? '').trim()
  const userId = token ? await userForEngineToken(token, ['home']) : null
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const today = todayKey()
  const meetings = await meetingsBetween(userId, addDays(today, -7), addDays(today, 120))
  return new Response(classesIcs(meetings, { tz: TZ }), {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'inline; filename="classes.ics"',
      'cache-control': 'private, no-store',
      'x-robots-tag': 'noindex',
    },
  })
}
