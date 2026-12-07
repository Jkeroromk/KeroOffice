import { auth } from '@clerk/nextjs/server'
import { isOwner, ownerId } from '@/lib/owner'

export { isOwner, ownerId }

/**
 * ALLOWED_USER_ID is the owner's Clerk user ID. Mail, revenue, push, the Kero-Bridge board,
 * Canvas and the morning brief are configured for the owner on this server and stay owner-only
 * (requireOwner). The office itself and its tasks are per user (requireUser + lib/live/scope.ts):
 * every signed-in user sees only their own rows.
 */
export async function requireOwner(): Promise<string | null> {
  const { userId } = await auth()
  const owner = ownerId()
  if (!userId || !owner || userId !== owner) return null
  return userId
}

/** Any signed-in user. Everything they read or write must be scoped to this id (lib/live/scope.ts). */
export async function requireUser(): Promise<string | null> {
  const { userId } = await auth()
  return userId || null
}
