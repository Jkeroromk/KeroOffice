import { createHmac, timingSafeEqual } from 'crypto'

/**
 * Machine-to-machine auth for mail-sync (NAS) and mail-inbound (Cloudflare Worker).
 *
 * The sender signs `${timestamp}.${rawBody}` with HMAC-SHA256 and sends:
 *   x-kero-source:    mail-sync | mail-inbound
 *   x-kero-timestamp: unix seconds
 *   x-kero-signature: hex digest
 * Older senders (from before the Hive → Kero Office rename) send the same three as x-hive-*; both are
 * accepted until every sender is updated (signedHeader below).
 * Each source has its own secret, so one leaked secret can be revoked alone.
 */

const MAX_SKEW_SECONDS = 300

/** One of the three signed-request headers: x-kero-* (current), or x-hive-* (older senders). */
export function signedHeader(headers: Headers, name: 'source' | 'timestamp' | 'signature'): string {
  return headers.get(`x-kero-${name}`) ?? headers.get(`x-hive-${name}`) ?? ''
}

/** The headers a sender adds: x-kero-*, plus the same as x-hive-* for receivers not updated yet. */
export function signedHeaders(source: string, timestamp: string, signature: string, legacySource = source): Record<string, string> {
  return {
    'x-kero-source': source,
    'x-kero-timestamp': timestamp,
    'x-kero-signature': signature,
    'x-hive-source': legacySource,
    'x-hive-timestamp': timestamp,
    'x-hive-signature': signature,
  }
}

const SECRETS: Record<string, string | undefined> = {
  'mail-sync': process.env.MAIL_SYNC_SECRET?.trim(),
  'mail-inbound': process.env.MAIL_INBOUND_SECRET?.trim(),
}

export type SignedSource = 'mail-sync' | 'mail-inbound'

export function sign(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
}

/** Returns the verified source, or null if the request must be rejected. */
export function verifySignature(headers: Headers, rawBody: string): SignedSource | null {
  const source = signedHeader(headers, 'source')
  const timestamp = signedHeader(headers, 'timestamp')
  const signature = signedHeader(headers, 'signature')

  const secret = SECRETS[source]
  if (!secret || secret.length < 32) return null

  const ts = Number(timestamp)
  if (!Number.isInteger(ts)) return null
  if (Math.abs(Date.now() / 1000 - ts) > MAX_SKEW_SECONDS) return null

  const expected = Buffer.from(sign(secret, timestamp, rawBody), 'hex')
  const given = Buffer.from(signature, 'hex')
  if (given.length !== expected.length) return null
  if (!timingSafeEqual(given, expected)) return null

  return source as SignedSource
}

/**
 * The NAS agents (agent-runner) sign with their own secret, AGENT_RUNNER_SECRET,
 * the same way. Kept apart from the mail sources so an agent can never post
 * mail into /api/mail/ingest, and mail-sync can never send pushes.
 */
export function verifyAgentSignature(headers: Headers, rawBody: string): boolean {
  const secret = process.env.AGENT_RUNNER_SECRET?.trim()
  if (!secret || secret.length < 32) return false
  if ((signedHeader(headers, 'source')) !== 'agent-runner') return false
  const timestamp = signedHeader(headers, 'timestamp')
  const ts = Number(timestamp)
  if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > MAX_SKEW_SECONDS) return false
  const expected = Buffer.from(sign(secret, timestamp, rawBody), 'hex')
  const given = Buffer.from(signedHeader(headers, 'signature'), 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/**
 * Jason's own PC (the Kero-Bridge runner and the KeroDeck Stream Deck plugin)
 * signs with KERO_DECK_SECRET, source "kero-deck", the same way. GET requests
 * sign an empty body. Kept apart from the other secrets: this one lives in a
 * file on the PC and can only post the runner's status and read the deck view.
 */
export function verifyDeckSignature(headers: Headers, rawBody: string): boolean {
  const secret = process.env.KERO_DECK_SECRET?.trim()
  if (!secret || secret.length < 32) return false
  if ((signedHeader(headers, 'source')) !== 'kero-deck') return false
  const timestamp = signedHeader(headers, 'timestamp')
  const ts = Number(timestamp)
  if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > MAX_SKEW_SECONDS) return false
  const expected = Buffer.from(sign(secret, timestamp, rawBody), 'hex')
  const given = Buffer.from(signedHeader(headers, 'signature'), 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/**
 * Kero Engine on Jason's PC (engine/kero-engine.mjs: the animals on his own Claude) signs with KERO_ENGINE_SECRET,
 * source "kero-engine". Its own secret, so it can only claim tasks, answer them and add 动态 lines.
 */
export function verifyEngineSignature(headers: Headers, rawBody: string): boolean {
  const secret = process.env.KERO_ENGINE_SECRET?.trim()
  if (!secret || secret.length < 32) return false
  if ((signedHeader(headers, 'source')) !== 'kero-engine') return false
  const timestamp = signedHeader(headers, 'timestamp')
  const ts = Number(timestamp)
  if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > MAX_SKEW_SECONDS) return false
  const expected = Buffer.from(sign(secret, timestamp, rawBody), 'hex')
  const given = Buffer.from(signedHeader(headers, 'signature'), 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}
