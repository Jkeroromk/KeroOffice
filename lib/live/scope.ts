import { isOwner } from '@/lib/mail/owner'

/**
 * Which AgentAction rows a user may see or change: their own (userId = them). The owner also gets the rows
 * with no userId, written before Kero Office had more than one user or by owner-only features (mail, revenue,
 * the bridge). Every per-user read and write in lib/live goes through this; a row of one user is never
 * visible to another.
 */
export function mine(userId: string): { userId: string } | { OR: [{ userId: string }, { userId: null }] } {
  if (!userId) throw new Error('scope: no user')
  return isOwner(userId) ? { OR: [{ userId }, { userId: null }] } : { userId }
}
