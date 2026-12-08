import { db } from '@/lib/db'
import { signalCommands } from '@/lib/mail/relay'
import { DONE, NEEDS_ACTION } from '@/lib/mail/send'
import { type ListFilter, listWhere } from '@/lib/mail/views'

// Kero Office-side message changes (read, star, trash, archive, done), applied at once
// and queued for mail-sync to write back to Gmail / Yahoo. Used by the single
// message PATCH and by the bulk route.

export type Patch = { read?: boolean; starred?: boolean; trash?: boolean; archive?: boolean; done?: boolean }

export function parsePatch(v: unknown): Patch | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const p: Patch = {}
  for (const k of ['read', 'starred', 'trash', 'archive', 'done'] as const) if (typeof r[k] === 'boolean') p[k] = r[k] as boolean
  return Object.keys(p).length ? p : null
}

/** Applies a patch to the owner's messages; returns how many changed. */
export async function applyPatch(userId: string, ids: string[], patch: Patch): Promise<number> {
  const messages = await db.mailMessage.findMany({
    where: { id: { in: ids }, account: { userId } },
    select: { id: true, imapUid: true, labels: true, account: { select: { kind: true } } },
  })
  const now = new Date()
  const commands: Array<{ kind: string; messageId: string }> = []

  for (const m of messages) {
    const data: Record<string, unknown> = {}
    const kinds: string[] = []
    if (typeof patch.read === 'boolean') {
      data.readAt = patch.read ? now : null
      kinds.push(patch.read ? 'mark_read' : 'mark_unread')
    }
    if (typeof patch.starred === 'boolean') {
      data.starred = patch.starred
      kinds.push(patch.starred ? 'star' : 'unstar')
    }
    if (patch.trash === true) {
      data.trashedAt = now
      kinds.push('trash')
    } else if (patch.trash === false) {
      data.trashedAt = null // restore in Kero Office only; IMAP restore is not supported
    }
    // support@ mail has no IMAP folder to archive into.
    const archive = patch.archive === true && m.account.kind !== 'cloudflare'
    let labels: string[] | null = null
    if (archive) {
      labels = [...m.labels.filter((l) => l !== 'archived'), 'archived']
      kinds.push('archive')
    }
    if (typeof patch.done === 'boolean') {
      const rest = (labels ?? m.labels).filter((l) => l !== NEEDS_ACTION && l !== DONE)
      labels = patch.done ? [...rest, DONE] : [NEEDS_ACTION, ...rest]
    }
    if (labels) data.labels = { set: labels }
    if (Object.keys(data).length === 0) continue
    await db.mailMessage.update({ where: { id: m.id }, data })
    if (m.imapUid !== null) for (const kind of kinds) commands.push({ kind, messageId: m.id })
  }

  if (commands.length) {
    await db.mailCommand.createMany({ data: commands })
    await signalCommands()
  }
  return messages.length
}

const ALL_AT_ONCE = 1000

/**
 * "全部已读": every unread message in the list being looked at, newest first, up to
 * 1000 a go. Only ever marks as read: nothing here can move or delete mail.
 */
export async function markAllRead(userId: string, filter: ListFilter): Promise<{ changed: number; more: boolean }> {
  // the same list the person sees: mail in their own categories is not in 人 / 通知 / 推广
  const own = (await db.mailCategory.findMany({ where: { userId }, select: { name: true } })).map((c) => c.name)
  const unread = await db.mailMessage.findMany({
    where: { AND: [listWhere(userId, { ...filter, own }), { readAt: null }] },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    take: ALL_AT_ONCE + 1,
    select: { id: true, imapUid: true },
  })
  const batch = unread.slice(0, ALL_AT_ONCE)
  if (!batch.length) return { changed: 0, more: false }
  await db.mailMessage.updateMany({ where: { id: { in: batch.map((m) => m.id) }, readAt: null }, data: { readAt: new Date() } })
  const commands = batch.filter((m) => m.imapUid !== null).map((m) => ({ kind: 'mark_read', messageId: m.id }))
  if (commands.length) {
    await db.mailCommand.createMany({ data: commands })
    await signalCommands()
  }
  return { changed: batch.length, more: unread.length > ALL_AT_ONCE }
}
