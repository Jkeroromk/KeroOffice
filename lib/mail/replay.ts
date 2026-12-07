import { db } from '@/lib/db'
import { signedHeader } from '@/lib/mail/signature'

/**
 * Replay guard for the HMAC-signed machine routes (mail-sync, mail-inbound, NAS agents, the
 * Kero-Bridge runner). A signature covers `${timestamp}.${body}` and is accepted for 5 minutes
 * (lib/mail/signature.ts); every sender signs each attempt afresh, so the same signature arriving
 * twice is a copy of an earlier request, not a retry. Call it after the signature checks out:
 *
 *   if (await isReplay(req.headers)) return NextResponse.json({ error: 'Replayed' }, { status: 409 })
 *
 * Until the SeenRequest table exists (a preview deploy never changes the database schema) the
 * guard lets requests through rather than stopping mail.
 */

const KEEP_MS = 10 * 60_000

export async function isReplay(headers: Headers): Promise<boolean> {
  const sig = signedHeader(headers, 'signature').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(sig)) return false // not a signed request: the caller has refused it already
  try {
    await db.seenRequest.create({ data: { sig } })
  } catch (e: any) {
    if (e?.code === 'P2002') return true // already seen
    if (e?.code === 'P2021') return false // table not there yet (preview deploy)
    throw e
  }
  // Housekeeping now and then: keep the table to the last few minutes.
  if (Math.random() < 0.05) {
    await db.seenRequest.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_MS) } } }).catch(() => {})
  }
  return false
}
