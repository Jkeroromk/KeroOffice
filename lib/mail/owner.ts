import { auth } from '@clerk/nextjs/server'

/**
 * Kero Office mail is single-user. ALLOWED_USER_ID is Jason's Clerk user ID; every
 * other signed-in user (if Clerk ever lets one in) gets nothing.
 */
export const ownerId = (): string | null => process.env.ALLOWED_USER_ID?.trim() || null

export async function requireOwner(): Promise<string | null> {
  const { userId } = await auth()
  const owner = ownerId()
  if (!userId || !owner || userId !== owner) return null
  return userId
}
