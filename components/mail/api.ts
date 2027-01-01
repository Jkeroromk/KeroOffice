// Client-side types and calls for Kero Office mail (see app/api/mail/*).

export type Account = {
  id: string
  kind: 'gmail' | 'yahoo' | 'cloudflare' | string
  address: string
  lastSyncedAt: string | null
  lastError: string | null
  backfillDone: boolean
}

export type ListItem = {
  id: string
  threadKey: string
  fromAddr: string
  fromName: string | null
  subject: string
  snippet: string
  summary: string | null
  labels: string[]
  importance: number
  receivedAt: string
  readAt: string | null
  starred: boolean
  folder: string
  hasBody: boolean
  account: { id: string; kind: string; address: string }
  /** When a reply to it was sent from Kero Office (list rows only). */
  repliedAt?: string | null
}

export type Attachment = { part: string; filename: string; mime: string; size: number; inline: boolean }

export type Draft = {
  id: string
  body: string
  subject: string | null
  toAddrs: string[]
  author: string
  status: 'draft' | 'sending' | 'sent' | 'failed' | 'discarded' | string
  error: string | null
  sentAt: string | null
  createdAt: string
}

export type Detail = ListItem & {
  drafts?: Draft[]
  toAddrs: string[]
  bodyText: string | null
  bodyHtml: string | null
  attachments: Attachment[] | null
  richAt: string | null
  trashedAt: string | null
}

export type View = 'people' | 'action' | 'notify' | 'promo' | 'inbox' | 'starred' | 'sent' | 'junk' | 'trash'

/** One of Jason's own categories (a label the mail AI applies from a sentence). */
export type Category = { id: string; name: string; prompt: string; unread: number }

export async function createCategory(name: string, prompt: string): Promise<Category> {
  const res = await fetch('/api/mail/categories', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, prompt }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(String(data?.error ?? `HTTP ${res.status}`))
  return data
}

export async function deleteCategory(id: string): Promise<void> {
  await json(await fetch(`/api/mail/categories/${id}`, { method: 'DELETE' }))
}

/** Rename a category and/or change its sentence. */
export async function updateCategory(id: string, name: string, prompt: string): Promise<Category & { promptChanged: boolean }> {
  const res = await fetch(`/api/mail/categories/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, prompt }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(String(data?.error ?? `HTTP ${res.status}`))
  return data
}

/** One step of sorting recent mail into a category; call again with `next` until it is null.
 *  resort (after an edit): messages that no longer fit lose the label. */
export async function applyCategoryStep(id: string, before: string | null, resort = false): Promise<{ processed: number; matched: number; next: string | null }> {
  const res = await fetch(`/api/mail/categories/${id}/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ before, resort }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(String(data?.error ?? `HTTP ${res.status}`))
  return data
}
export type Unread = Record<'people' | 'action' | 'notify' | 'promo' | 'junk', number>

export type Sender = {
  fromAddr: string
  fromName: string | null
  account: string
  count90d: number
  opened90d: number
  perMonth: number
  lastReceived: string
  lastOpened: string | null
  method: 'one_click' | 'mailto' | 'none'
  rule: string | null
  suggested: boolean
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json() as Promise<T>
}

export async function listMessages(opts: {
  view: View
  label?: string | null
  q?: string
  cursor?: string | null
  account?: string | null
}): Promise<{
  accounts: Account[]
  accountUnread?: Record<string, number> | null
  categories?: Category[] | null
  messages: ListItem[]
  nextCursor: string | null
  unread: Unread | null
  muse?: boolean
  ai?: 'meta' | 'workers' | null
}> {
  const p = new URLSearchParams({ view: opts.view })
  if (opts.label) p.set('label', opts.label)
  if (opts.q) p.set('q', opts.q)
  if (opts.cursor) p.set('cursor', opts.cursor)
  if (opts.account) p.set('account', opts.account)
  return json(await fetch(`/api/mail/messages?${p}`, { cache: 'no-store' }))
}

export async function getMessage(id: string): Promise<Detail> {
  return json(await fetch(`/api/mail/messages/${id}`, { cache: 'no-store' }))
}

export async function patchMessage(
  id: string,
  patch: { read?: boolean; starred?: boolean; trash?: boolean; archive?: boolean; done?: boolean },
): Promise<void> {
  await json(
    await fetch(`/api/mail/messages/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  )
}

export async function requestBody(id: string): Promise<{ status: 'ready' | 'queued' | 'upgrading' | 'unavailable' }> {
  return json(await fetch(`/api/mail/messages/${id}/body`, { method: 'POST' }))
}

export type FileStatus = 'ready' | 'pending' | 'failed' | 'too_large' | 'none' | 'unavailable'

export const attachmentUrl = (id: string, part: string) =>
  `/api/mail/messages/${id}/attachments/${encodeURIComponent(part)}`

/** Ask mail-sync to fetch an attachment from Gmail / Yahoo (instant if already here). */
export async function requestAttachment(id: string, part: string): Promise<FileStatus> {
  return (await json<{ status: FileStatus }>(await fetch(attachmentUrl(id, part), { method: 'POST' }))).status
}

export async function attachmentStatus(id: string, part: string): Promise<FileStatus> {
  return (await json<{ status: FileStatus }>(await fetch(`${attachmentUrl(id, part)}?status=1`, { cache: 'no-store' }))).status
}

export function fileSize(n: number): string {
  if (!n) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

/** Start a reply: the AI writes a first draft (ai) or an empty one. Nothing is sent. */
export async function startReply(id: string, ai: boolean): Promise<Draft> {
  const res = await fetch(`/api/mail/messages/${id}/reply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ai }),
  })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      msg = String((await res.json()).error ?? msg)
    } catch {}
    throw new Error(msg)
  }
  return res.json()
}

/** Send (after Jason confirmed) or discard a draft. */
export async function draftAction(id: string, action: 'send' | 'discard', body?: string): Promise<Draft> {
  const res = await fetch(`/api/mail/drafts/${id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, body }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok && !data?.status) throw new Error(String(data?.error ?? `HTTP ${res.status}`))
  return data
}

/** Ask the mail AI to label and summarise one message now. Throws 'not-configured' if none is set up. */
export async function askMuse(id: string): Promise<void> {
  const res = await fetch(`/api/mail/messages/${id}/muse`, { method: 'POST' })
  if (res.status === 503) throw new Error('not-configured')
  await json(res)
}

export async function listSenders(): Promise<{ senders: Sender[]; handled?: Sender[] }> {
  return json(await fetch('/api/mail/subscriptions', { cache: 'no-store' }))
}

/** 拉黑 search: any sender whose address or name contains q (from all mail, not only promos). */
export type FoundSender = { fromAddr: string; fromName: string | null; account: string; lastReceived: string; rule: string | null }
export async function searchSenders(q: string): Promise<FoundSender[]> {
  const r = await json<{ results: FoundSender[] }>(await fetch(`/api/mail/subscriptions?q=${encodeURIComponent(q)}`, { cache: 'no-store' }))
  return r.results
}

export async function senderAction(
  fromAddr: string,
  action: 'unsubscribe' | 'trash_rule' | 'keep' | 'undo',
  trashExisting = false,
): Promise<{ ok: boolean; method?: string; trashed?: number; status?: number; fallback?: 'trash'; page?: string }> {
  const res = await fetch('/api/mail/subscriptions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fromAddr, action, trashExisting }),
  })
  return res.json()
}

/** Same changes as patchMessage, for many messages at once. */
export async function bulkPatch(
  ids: string[],
  patch: { read?: boolean; starred?: boolean; trash?: boolean; archive?: boolean; done?: boolean },
): Promise<void> {
  await json(
    await fetch('/api/mail/messages/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids, patch }),
    }),
  )
}

/** "全部已读" for the list being looked at (up to 1000 a go; `more` says older unread mail is left). */
export async function markAllRead(filter: {
  view: View
  label?: string | null
  q?: string
  account?: string | null
}): Promise<{ changed: number; more: boolean }> {
  return json(
    await fetch('/api/mail/messages/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ all: filter, patch: { read: true } }),
    }),
  )
}

// ── Formatting ────────────────────────────────────────
export function when(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const days = Math.floor((now.setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days <= 0) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (days === 1) return '昨天'
  if (days < 7) return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
  if (d.getFullYear() === new Date().getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

/** Mailbox name as shown everywhere: Gmail, Yahoo, support@, social@ ... */
export function accountName(a: { kind: string; address: string }): string {
  if (a.kind === 'gmail') return 'Gmail'
  if (a.kind === 'yahoo') return 'Yahoo'
  return `${a.address.split('@')[0]}@`
}

/** Order of the mailbox list (and the default mailbox: the first). */
export function sortAccounts<T extends { kind: string; address: string }>(list: T[]): T[] {
  const rank = (k: string) => (k === 'gmail' ? 0 : k === 'yahoo' ? 1 : 2)
  return [...list].sort((a, b) => rank(a.kind) - rank(b.kind) || a.address.localeCompare(b.address))
}

export function accountBadge(a: { kind: string; address: string }): string {
  if (a.kind === 'gmail') return 'G'
  if (a.kind === 'yahoo') return 'Y'
  // support@ → Su, social@ → So (one letter would not tell them apart)
  const local = a.address.split('@')[0]
  return local ? local.charAt(0).toUpperCase() + local.slice(1, 2) : '@'
}

/** Tint slot of a mailbox badge: fixed for Gmail / Yahoo, by address for your own domain. */
export function boxSlot(a: { kind: string; address: string }): number {
  if (a.kind === 'gmail') return 1
  if (a.kind === 'yahoo') return 3
  return [5, 0, 2, 4][avatarSlot(a.address) % 4]
}

/** Stable avatar colour slot (0-5) for a sender. */
export function avatarSlot(key: string): number {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return h % 6
}

export function initial(name: string | null, addr: string): string {
  const s = (name || addr).replace(/^["'\s]+/, '')
  return (s[0] || '?').toUpperCase()
}
