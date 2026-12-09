import { sign, signedHeaders } from '@/lib/mail/signature'

// Talks to workers/mail-relay. Kero Office pokes it when commands are queued, so
// mail-sync (which polls the relay, not Kero Office) knows to come and fetch them.
// That keeps Neon asleep the rest of the time.

const RELAY_URL = (process.env.RELAY_URL ?? '').trim().replace(/\/$/, '')
// KERO_RELAY_SECRET; HIVE_RELAY_SECRET is its old name, read until it is removed from Vercel.
const SECRET = (process.env.KERO_RELAY_SECRET ?? process.env.HIVE_RELAY_SECRET ?? '').trim()

export const relayConfigured = () => RELAY_URL.length > 0 && SECRET.length >= 32

async function call(path: string, method: 'GET' | 'POST', payload: unknown = {}, timeoutMs = 15_000) {
  if (!relayConfigured()) return null
  const body = method === 'POST' ? JSON.stringify(payload) : ''
  const ts = Math.floor(Date.now() / 1000).toString()
  const res = await fetch(`${RELAY_URL}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      // source "kero-office"; the relay Worker from before the rename knows this sender as "hive".
      ...signedHeaders('kero-office', ts, sign(SECRET, ts, body), 'hive'),
    },
    ...(method === 'POST' ? { body } : {}),
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    let detail = ''
    try {
      detail = String(((await res.json()) as { error?: unknown }).error ?? '')
    } catch {}
    throw new Error(`relay ${path} -> HTTP ${res.status}${detail ? `: ${detail}` : ''}`)
  }
  return res.json()
}

/** Run a chat prompt on Workers AI (open-source model) through the relay. */
export async function relayClassify(
  messages: Array<{ role: string; content: string }>,
  format: 'json' | 'text' = 'json',
): Promise<string> {
  return (await relayRun(messages, format)).text
}

/**
 * The same, asking for one model by id (lib/ai/models.ts). The relay falls
 * back to its default model when that one is unavailable, and says which
 * model really answered.
 */
export async function relayRun(
  messages: Array<{ role: string; content: string }>,
  format: 'json' | 'text' = 'json',
  model?: string,
): Promise<{ text: string; model: string | null }> {
  const out = (await call('/classify', 'POST', { messages, format, ...(model ? { model } : {}) }, 50_000)) as {
    text?: unknown
    model?: unknown
  } | null
  if (!out || typeof out.text !== 'string') throw new Error('relay /classify returned no text')
  return { text: out.text, model: typeof out.model === 'string' ? out.model : null }
}

/** Read a screenshot or PDF with an open-source model on Workers AI (上传课表, lib/school/import.ts). */
export async function relayVision(mime: string, base64: string, prompt: string): Promise<string> {
  const out = (await call('/vision', 'POST', { mime, data: base64, prompt }, 55_000)) as { text?: unknown } | null
  if (!out || typeof out.text !== 'string') throw new Error('relay /vision returned no text')
  return out.text
}

/** Best effort: if it fails, mail-sync still does a full check every 15 minutes. */
export async function signalCommands(): Promise<void> {
  try {
    await call('/signal', 'POST')
  } catch (err) {
    console.error('[mail] relay signal failed', err)
  }
}

export async function relayStatus(): Promise<unknown> {
  return call('/status', 'GET')
}
