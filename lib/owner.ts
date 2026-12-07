/**
 * Who Kero Office works for, as the AI prompts describe them. Nothing about the owner is written
 * into the code: it comes from server environment variables (Vercel → Settings → Environment
 * Variables), so the repository can be public.
 *
 *   OWNER_NAME     first name the prompts and the morning brief use        (default: the owner / 主人)
 *   OWNER_ABOUT    one or two sentences about them, any language — their work, their app,
 *                  their support address — so the AI understands their mail (default: none)
 *   OWNER_SIGNOFF  how drafted replies are signed, as an instruction to the AI
 *                  (default: sign with OWNER_NAME)
 *   MAIL_FROM_NAME the display name on mail sent from their own mailboxes (lib/mail/send.ts)
 */

const name = (process.env.OWNER_NAME ?? '').trim()

/** The owner's name for an English or a Chinese prompt. */
export function ownerName(lang: 'en' | 'zh' = 'en'): string {
  return name || (lang === 'zh' ? '主人' : 'the owner')
}

/** "About the owner" for a prompt: the sentence, or nothing. */
export const ownerAbout = (): string => (process.env.OWNER_ABOUT ?? '').trim().slice(0, 600)

/** Sign-off instruction for drafted replies. */
export function ownerSignoff(): string {
  const rule = (process.env.OWNER_SIGNOFF ?? '').trim()
  if (rule) return rule.slice(0, 300)
  return name ? `Sign off with "${name}".` : 'End with a short friendly closing, no name.'
}

/** ALLOWED_USER_ID: the owner's Clerk user ID. Kept here, free of Clerk, so lib/live/scope.ts loads anywhere. */
export const ownerId = (): string | null => process.env.ALLOWED_USER_ID?.trim() || null

export const isOwner = (userId: string | null | undefined): boolean => !!userId && userId === ownerId()
