import { NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { notifyOwner, pushConfigured } from '@/lib/push'

// POST /api/push/test — sends a test notification to every device. Owner only.

export const runtime = 'nodejs'

export async function POST() {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!pushConfigured()) return NextResponse.json({ error: 'VAPID keys not set' }, { status: 503 })
  const out = await notifyOwner({ title: 'Kero Office', body: '推送通了 🐸 紧急邮件和 agent 提醒会这样出现。', url: '/mail', tag: 'test' }, 'jason')
  return NextResponse.json(out)
}
