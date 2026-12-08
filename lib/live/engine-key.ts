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
 *  - Two kinds. An engine key ("kero_…") runs the engine: claims tasks, posts results and events. An events key
 *    ("keroev_…") may only post lines to the animals' 动态 (op "event"): it is for Claude in Jason's claude.ai
 *    projects (美术工坊, 技术组…) to report "started / done / waiting for you", so a leaked one can make an
 *    animal move and nothing else. The kind lives in the token's prefix, which is part of what is hashed, so it
 *    cannot be changed without making a different (unknown) token; the row marks it in `hint` ("ev:" + last 4)
 *    so no schema change is needed.
 */

export const TOKEN_PREFIX = 'kero_'
export const EVENTS_PREFIX = 'keroev_'
const EVENTS_HINT = 'ev:'
export const MAX_ACTIVE_KEYS = 5
const TOUCH_MS = 5 * 60_000

export type KeyScope = 'engine' | 'events'
export type EngineKeyView = { id: string; name: string | null; hint: string; scope: KeyScope; createdAt: string; lastUsedAt: string | null }

export const hashToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex')

const BODY = /^[A-Za-z0-9_-]{43}$/
/** What a token may do, from its prefix; null when it is not shaped like one of ours. */
export function tokenScope(t: string): KeyScope | null {
  if (t.startsWith(EVENTS_PREFIX)) return BODY.test(t.slice(EVENTS_PREFIX.length)) ? 'events' : null
  if (t.startsWith(TOKEN_PREFIX)) return BODY.test(t.slice(TOKEN_PREFIX.length)) ? 'engine' : null
  return null
}

/** Makes a key and returns its token, the only time the token exists outside the user's machine. */
export async function createEngineKey(userId: string, name?: string, scope: KeyScope = 'engine'): Promise<{ token: string; key: EngineKeyView } | { error: string }> {
  if (!userId) throw new Error('engine-key: no user')
  const active = await db.engineKey.count({ where: { userId, revokedAt: null } })
  if (active >= MAX_ACTIVE_KEYS) return { error: `最多 ${MAX_ACTIVE_KEYS} 把钥匙，先撤掉一把不用的` }
  const token = (scope === 'events' ? EVENTS_PREFIX : TOKEN_PREFIX) + randomBytes(32).toString('base64url')
  const hint = (scope === 'events' ? EVENTS_HINT : '') + token.slice(-4)
  const row = await db.engineKey.create({
    data: { userId, tokenHash: hashToken(token), hint, name: name?.trim().slice(0, 40) || null },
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
  if (!tokenScope(token)) return null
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
  const events = r.hint.startsWith(EVENTS_HINT)
  return { id: r.id, name: r.name, hint: events ? r.hint.slice(EVENTS_HINT.length) : r.hint, scope: events ? 'events' : 'engine', createdAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt?.toISOString() ?? null }
}
