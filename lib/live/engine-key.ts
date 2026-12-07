import { createHash, randomBytes } from 'crypto'
import { db } from '@/lib/db'

/**
 * Each user's own Kero Engine key: how an engine on someone's PC or NAS proves whose office it works for.
 *
 *  - The token is 32 random bytes ("kero_" + base64url), shown once when made. Only its SHA-256 is stored, so the
 *    database alone cannot act as anyone's engine.
 *  - The engine sends it as "Authorization: Bearer <token>" to /api/live/engine (HTTPS), and every op there is then
 *    scoped to that key's user (lib/live/scope.ts): one user's engine never sees another user's tasks.
 *  - A user can hold a few keys (one per machine) and revoke each on /engine; a revoked key stops at once.
 */

export const TOKEN_PREFIX = 'kero_'
export const MAX_ACTIVE_KEYS = 5
const TOUCH_MS = 5 * 60_000

export type EngineKeyView = { id: string; name: string | null; hint: string; createdAt: string; lastUsedAt: string | null }

export const hashToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex')

const looksLikeToken = (t: string) => t.startsWith(TOKEN_PREFIX) && /^[A-Za-z0-9_-]{43}$/.test(t.slice(TOKEN_PREFIX.length))

/** Makes a key and returns its token, the only time the token exists outside the user's machine. */
export async function createEngineKey(userId: string, name?: string): Promise<{ token: string; key: EngineKeyView } | { error: string }> {
  if (!userId) throw new Error('engine-key: no user')
  const active = await db.engineKey.count({ where: { userId, revokedAt: null } })
  if (active >= MAX_ACTIVE_KEYS) return { error: `最多 ${MAX_ACTIVE_KEYS} 把钥匙，先撤掉一把不用的` }
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url')
  const row = await db.engineKey.create({
    data: { userId, tokenHash: hashToken(token), hint: token.slice(-4), name: name?.trim().slice(0, 40) || null },
  })
  return { token, key: view(row) }
}

export async function listEngineKeys(userId: string): Promise<EngineKeyView[]> {
  const rows = await db.engineKey.findMany({ where: { userId, revokedAt: null }, orderBy: { createdAt: 'desc' } })
  return rows.map(view)
}

/** Revokes one of the user's own keys; false when the id is not theirs or already revoked. */
export async function revokeEngineKey(userId: string, id: string): Promise<boolean> {
  const out = await db.engineKey.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } })
  return out.count === 1
}

/** The user a live (not revoked) token belongs to, or null. */
export async function userForEngineToken(token: string): Promise<string | null> {
  if (!looksLikeToken(token)) return null
  const row = await db.engineKey.findUnique({ where: { tokenHash: hashToken(token) } })
  if (!row || row.revokedAt) return null
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > TOUCH_MS) {
    await db.engineKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => {})
  }
  return row.userId
}

/** The bearer token of a request, or "" when it has none. */
export function bearerToken(headers: Headers): string {
  const h = headers.get('authorization') ?? ''
  return /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : ''
}

function view(r: { id: string; name: string | null; hint: string; createdAt: Date; lastUsedAt: Date | null }): EngineKeyView {
  return { id: r.id, name: r.name, hint: r.hint, createdAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt?.toISOString() ?? null }
}
