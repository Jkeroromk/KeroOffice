import { NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { syncAll } from '@/lib/revenue/sync'

// POST /api/revenue/sync — the page's 刷新 button: sync Stripe and RevenueCat now. Owner only.

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST() {
  if (!(await requireOwner())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const results = await syncAll()
  return NextResponse.json({ results })
}
