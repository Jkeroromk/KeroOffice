import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireOwner } from '@/lib/mail/owner'
import { pushConfigured, vapidPublicKey } from '@/lib/push'

// Web Push subscriptions for this browser / installed app (lib/push.ts).
// GET    /api/push                                   → { configured, publicKey, devices }
// POST   /api/push { endpoint, keys: { p256dh, auth } } → save this device
// DELETE /api/push { endpoint }                      → forget this device
// Owner only.

export const runtime = 'nodejs'

// Kero Office's server POSTs to the endpoint, so only real push services are accepted.
const PUSH_HOSTS = ['.push.apple.com', 'fcm.googleapis.com', '.push.services.mozilla.com', '.notify.windows.com']

function okEndpoint(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 1000) return null
  try {
    const u = new URL(v)
    if (u.protocol !== 'https:') return null
    const host = u.hostname
    return PUSH_HOSTS.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h)) ? v : null
  } catch {
    return null
  }
}

const key = (v: unknown, min: number, max: number) =>
  typeof v === 'string' && /^[A-Za-z0-9_-]+={0,2}$/.test(v) && v.length >= min && v.length <= max ? v.replace(/=+$/, '') : null

export async function GET() {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const devices = await db.pushSubscription.count({ where: { userId } })
  return NextResponse.json({ configured: pushConfigured(), publicKey: vapidPublicKey() || null, devices })
}

export async function POST(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!pushConfigured()) return NextResponse.json({ error: 'VAPID keys not set' }, { status: 503 })

  const body = await req.json().catch(() => null)
  const endpoint = okEndpoint(body?.endpoint)
  const p256dh = key(body?.keys?.p256dh, 80, 100) // 65 bytes → 87 chars
  const auth = key(body?.keys?.auth, 16, 32) // 16 bytes → 22 chars
  if (!endpoint || !p256dh || !auth) return NextResponse.json({ error: 'Bad subscription' }, { status: 400 })

  const userAgent = req.headers.get('user-agent')?.slice(0, 300) ?? null
  await db.pushSubscription.upsert({
    where: { endpoint },
    create: { userId, endpoint, p256dh, auth, userAgent },
    update: { userId, p256dh, auth, userAgent, failCount: 0 },
  })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  if (typeof body?.endpoint !== 'string') return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  await db.pushSubscription.deleteMany({ where: { userId, endpoint: body.endpoint } })
  return NextResponse.json({ ok: true })
}
