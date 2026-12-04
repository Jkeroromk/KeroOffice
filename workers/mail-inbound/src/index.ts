// hive-mail-inbound: Cloudflare Email Worker for your own domain (support@, social@, ...).
//
// For each message: push the parsed message to Hive's /api/mail/ingest (signed
// with HMAC-SHA256). Only if Hive does not accept it is the message forwarded to
// BACKUP_TO (Gmail), so nothing is lost and Gmail gets no duplicate copies
// otherwise. Optionally also stores the raw message in R2 (MAIL_RAW binding).
// Design: docs/mail/SPEC.md.

import PostalMime from 'postal-mime'

interface Env {
  HIVE_URL: string
  BACKUP_TO: string
  MAIL_INBOUND_SECRET: string
  MAIL_RAW?: R2Bucket // optional: see wrangler.toml
}

const MAX_TEXT_CHARS = 200_000
const MAX_HTML_CHARS = 700_000 // including inline images
const MAX_INLINE_BYTES = 400_000
const MAX_ATTACHMENT_BYTES = 20_000_000
const CHUNK_BYTES = 2_500_000

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

type Parsed = Awaited<ReturnType<typeof PostalMime.parse>>
type Att = Parsed['attachments'][number]
const bytesOf = (a: Att) => (typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content))
const cidOf = (a: Att) => (a.contentId ? a.contentId.replace(/^<|>$/g, '') : null)

// Scripts and comments out, repeated until nothing changes, so a nested
// "<scr<script></script>ipt>" cannot rebuild a tag. The mail is shown in a
// sandboxed iframe without allow-scripts anyway; this is a second fence.
function stripScripts(html: string): string {
  let prev: string
  do {
    prev = html
    html = html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<!--[\s\S]*?--!?>/g, '')
  } while (html !== prev)
  return html.replace(/<script\b[^>]*>/gi, '').replace(/<!--/g, '')
}

// HTML as sent, minus scripts; cid: images embedded as data: URLs.
function prepareHtml(parsed: Parsed): string | null {
  if (!parsed.html) return null
  let html = stripScripts(parsed.html)
  if (html.length > MAX_HTML_CHARS) return null
  let budget = MAX_INLINE_BYTES
  for (const a of parsed.attachments) {
    const cid = cidOf(a)
    if (!cid || !a.mimeType.startsWith('image/') || !html.includes(`cid:${cid}`)) continue
    const b = bytesOf(a)
    if (b.length > budget) continue
    budget -= b.length
    html = html.split(`cid:${cid}`).join(`data:${a.mimeType};base64,${toBase64(b)}`)
  }
  return html.length <= MAX_HTML_CHARS ? html : null
}

async function signedPost(env: Env, path: string, body: string, timeoutMs = 25_000): Promise<Response> {
  const ts = Math.floor(Date.now() / 1000).toString()
  return fetch(`${env.HIVE_URL}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-hive-source': 'mail-inbound',
      'x-hive-timestamp': ts,
      'x-hive-signature': await hmacHex(env.MAIL_INBOUND_SECRET, `${ts}.${body}`),
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  })
}

async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export default {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    const id = crypto.randomUUID()
    let delivered = false

    try {
      const raw = new Uint8Array(await new Response(message.raw).arrayBuffer())

      // Raw message to R2, only if a bucket is bound (optional).
      let rawKey: string | null = null
      if (env.MAIL_RAW) {
        rawKey = `${new Date().toISOString().slice(0, 10)}/${id}.eml`
        await env.MAIL_RAW.put(rawKey, raw, { httpMetadata: { contentType: 'message/rfc822' } })
      }

      const parsed = await PostalMime.parse(raw)
      const messageId = parsed.messageId ?? `<${id}@hive-mail-inbound>`
      const header = (name: string) =>
        parsed.headers.find((h) => h.key === name)?.value?.replace(/\s+/g, ' ').trim() || null
      const refs = parsed.references ? parsed.references.split(/\s+/).filter(Boolean) : []
      const body = JSON.stringify({
        account: { kind: 'cloudflare', address: message.to.toLowerCase() },
        message: {
          messageId,
          inReplyTo: parsed.inReplyTo ?? null,
          references: refs,
          from: {
            address: parsed.from?.address ?? message.from,
            name: parsed.from?.name || null,
          },
          to: (parsed.to ?? []).map((t) => t.address).filter(Boolean),
          subject: parsed.subject ?? '',
          text: (parsed.text ?? '').slice(0, MAX_TEXT_CHARS) || null,
          html: prepareHtml(parsed),
          rich: true,
          attachments: parsed.attachments.slice(0, 50).map((a, i) => ({
            part: String(i + 1),
            filename: a.filename || `附件 ${i + 1}`,
            mime: a.mimeType || 'application/octet-stream',
            size: bytesOf(a).length,
            inline: Boolean(cidOf(a)) && a.disposition !== 'attachment',
          })),
          receivedAt: parsed.date ? new Date(parsed.date).toISOString() : new Date().toISOString(),
          rawKey,
          listUnsubscribe: header('list-unsubscribe'),
          listUnsubscribePost: header('list-unsubscribe-post'),
        },
      })
      // Hive labels support@ mail with the AI before it answers, so allow time.
      const res = await signedPost(env, '/api/mail/ingest', body, 55_000)
      delivered = res.ok
      if (!res.ok) console.error(`ingest failed: HTTP ${res.status} (${id})`)

      // This is the only copy of support@ mail, so its attachments go to Hive now
      // (inline images are already embedded in the HTML).
      if (delivered) {
        for (const [i, a] of parsed.attachments.slice(0, 50).entries()) {
          const bytes = bytesOf(a)
          if (bytes.length === 0 || bytes.length > MAX_ATTACHMENT_BYTES) continue
          const total = Math.ceil(bytes.length / CHUNK_BYTES)
          for (let seq = 0; seq < total; seq++) {
            const piece = JSON.stringify({
              address: message.to.toLowerCase(),
              messageId,
              part: String(i + 1),
              seq,
              total,
              mime: a.mimeType,
              data: toBase64(bytes.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES)),
            })
            const r = await signedPost(env, '/api/mail/attachments', piece).catch(() => null)
            if (!r?.ok) console.error(`attachment ${i + 1} failed (${id})`)
          }
        }
      }
    } catch (err) {
      console.error(`ingest error (${id}): ${String(err)}`)
    }

    // Hive did not take it (down, error, timeout): hand the message to Gmail so
    // it is never lost. If this throws too, Cloudflare bounces / retries.
    if (!delivered) await message.forward(env.BACKUP_TO)
  },
}
