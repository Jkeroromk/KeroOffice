import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign as cryptoSign,
  type KeyObject,
} from 'crypto'
import { db } from '@/lib/db'
import { ownerId } from '@/lib/mail/owner'

/**
 * Web Push with no extra dependency: VAPID (RFC 8292) for who is sending,
 * aes128gcm (RFC 8291) for the payload, both with Node's own crypto.
 *
 * This is the one channel Kero Office uses to reach Jason's phone ("only these reach
 * you"): urgent mail from Muse, and later anything the NAS agents send through
 * /api/push/notify.
 *
 * Keys: `node scripts/vapid-keys.mjs` prints VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY.
 */

const PUBLIC = (process.env.VAPID_PUBLIC_KEY ?? '').trim()
const PRIVATE = (process.env.VAPID_PRIVATE_KEY ?? '').trim()
const SUBJECT = (process.env.VAPID_SUBJECT ?? 'mailto:admin@example.com').trim()

export const pushConfigured = () => PUBLIC.length > 0 && PRIVATE.length > 0
export const vapidPublicKey = () => PUBLIC

export type PushMessage = {
  title: string
  body: string
  /** Opened when the notification is tapped (same origin, e.g. /mail?m=...). */
  url?: string
  /** Same tag replaces the previous notification instead of stacking. */
  tag?: string
}

export type Subscription = { endpoint: string; p256dh: string; auth: string }

const b64u = (buf: Buffer) => buf.toString('base64url')
const unb64u = (s: string) => Buffer.from(s, 'base64url')

// ── VAPID ──────────────────────────────────────────────

let signingKey: KeyObject | null = null
function vapidKey(): KeyObject {
  if (signingKey) return signingKey
  const pub = unb64u(PUBLIC)
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID_PUBLIC_KEY is not an uncompressed P-256 key')
  signingKey = createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: PRIVATE, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
    format: 'jwk',
  })
  return signingKey
}

/** `Authorization` header value for one push service origin. */
export function vapidAuth(endpoint: string, now = Math.floor(Date.now() / 1000)): string {
  const aud = new URL(endpoint).origin
  const header = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = b64u(Buffer.from(JSON.stringify({ aud, exp: now + 12 * 3600, sub: SUBJECT })))
  const input = `${header}.${claims}`
  const sig = cryptoSign('sha256', Buffer.from(input), { key: vapidKey(), dsaEncoding: 'ieee-p1363' })
  return `vapid t=${input}.${b64u(sig)}, k=${PUBLIC}`
}

// ── aes128gcm payload encryption (RFC 8291) ─────────────

const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, len: number) => Buffer.from(hkdfSync('sha256', ikm, salt, info, len))

export function encrypt(sub: Pick<Subscription, 'p256dh' | 'auth'>, plaintext: Buffer): Buffer {
  const uaPublic = unb64u(sub.p256dh)
  const authSecret = unb64u(sub.auth)
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('bad subscription keys')

  const ecdh = createECDH('prime256v1')
  const asPublic = ecdh.generateKeys()
  const shared = ecdh.computeSecret(uaPublic)
  const salt = randomBytes(16)

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic])
  const ikm = hkdf(authSecret, shared, keyInfo, 32)
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12)

  // One record: the payload, then the 0x02 "last record" delimiter, no padding.
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])

  const rs = Buffer.alloc(4)
  rs.writeUInt32BE(4096)
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body])
}

// ── Sending ────────────────────────────────────────────

const MAX_PAYLOAD = 3000 // push services accept ~4 KB after encryption

/** Sends one push. Returns the push service's HTTP status (201 = accepted). */
export async function sendPush(sub: Subscription, msg: PushMessage): Promise<number> {
  const payload = Buffer.from(
    JSON.stringify({
      title: msg.title.slice(0, 120),
      body: msg.body.slice(0, 400),
      url: msg.url && msg.url.startsWith('/') ? msg.url : '/mail',
      tag: msg.tag?.slice(0, 64),
    }),
  )
  if (payload.length > MAX_PAYLOAD) throw new Error('push payload too large')
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      authorization: vapidAuth(sub.endpoint),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(24 * 3600),
      urgency: 'high',
    },
    body: new Uint8Array(encrypt(sub, payload)),
    signal: AbortSignal.timeout(10_000),
  })
  return res.status
}

/**
 * Push to every device Jason has turned notifications on for. Subscriptions
 * the push service says are gone (404 / 410) are deleted. Never throws.
 */
export async function notifyOwner(msg: PushMessage, agent = 'muse'): Promise<{ sent: number; failed: number }> {
  const userId = ownerId()
  if (!pushConfigured() || !userId) return { sent: 0, failed: 0 }
  let sent = 0
  let failed = 0
  try {
    const subs = await db.pushSubscription.findMany({ where: { userId } })
    await Promise.all(
      subs.map(async (s) => {
        try {
          const status = await sendPush(s, msg)
          if (status >= 200 && status < 300) {
            sent++
            await db.pushSubscription.update({ where: { id: s.id }, data: { lastOkAt: new Date(), failCount: 0 } })
          } else if (status === 404 || status === 410) {
            failed++
            await db.pushSubscription.delete({ where: { id: s.id } })
          } else {
            failed++
            console.error('[push] service answered', status, new URL(s.endpoint).host)
            await db.pushSubscription.update({ where: { id: s.id }, data: { failCount: { increment: 1 } } })
          }
        } catch (err) {
          failed++
          console.error('[push] send failed', err)
        }
      }),
    )
    if (subs.length) {
      await db.agentAction.create({
        data: { agent, action: 'push', target: msg.tag ?? null, detail: `${msg.title} — ${sent}/${subs.length} devices` },
      })
    }
  } catch (err) {
    console.error('[push] notifyOwner failed', err)
  }
  return { sent, failed }
}
