// mail-sync: mirrors Gmail and Yahoo into Kero Office and writes Kero Office's changes back.
// Runs on the NAS in Docker. Design: docs/mail/SPEC.md.
//
// - Inbox, Sent and Junk; new mail arrives within seconds (IMAP IDLE on INBOX,
//   Sent checked every few minutes, Junk only hourly and headers-only:
//   spam bodies are never downloaded, opening one fetches it on demand).
// - Full history: backfilled newest-first in small batches. Mail newer than
//   BODY_DAYS gets its text body; older mail is headers only, and its body is
//   fetched when you open it in Kero Office.
// - Two-way: read / star changes made in Gmail or Yahoo flow to Kero Office; read /
//   star / trash / archive done in Kero Office are written back over IMAP.
// - Outbound only: the NAS opens no port. It asks workers/mail-relay every 10 s
//   whether Kero Office queued changes, and only then calls /api/mail/commands, so
//   Kero Office's database can sleep. Heartbeat (every 5 min) also goes to the relay.
//   Every request is HMAC-signed.
// - Logs never contain subjects or bodies (the ops agent reads these logs).

import { createHmac } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer/index.js'

const readSecret = (name, envFallback) => {
  const file = `/run/secrets/${name}`
  if (existsSync(file)) return readFileSync(file, 'utf8').trim()
  return process.env[envFallback] ?? ''
}

// KERO_URL; HIVE_URL is its old name, still read so an older docker-compose.yml keeps working.
const KERO_URL = (process.env.KERO_URL ?? process.env.HIVE_URL ?? '').replace(/\/$/, '')
// workers/mail-relay: heartbeat and "anything to do?" go here, so Kero Office's database can sleep.
const RELAY_URL = (process.env.RELAY_URL ?? '').replace(/\/$/, '')
const SECRET = readSecret('mail_sync_secret', 'MAIL_SYNC_SECRET')
// [{ "kind": "gmail", "address": "...", "host": "imap.gmail.com", "user": "...", "pass": "<app password>" }, ...]
const ACCOUNTS = JSON.parse(readSecret('mail_accounts', 'MAIL_ACCOUNTS') || '[]')
const sentReplies = new Set() // send_mail command ids already sent (this run)
const STATE_FILE = process.env.STATE_FILE ?? '/data/state.json'
const BODY_DAYS = Number(process.env.BODY_DAYS ?? 365)
const BATCH = 100
const HEARTBEAT_MS = 5 * 60_000
const SIGNAL_POLL_MS = 10_000
const FULL_COMMAND_CHECK_MS = 15 * 60_000
const OTHER_FOLDERS_MS = 5 * 60_000
const JUNK_CHECK_MS = 60 * 60_000 // junk is noise: scan hourly, not with Sent
const MAX_TEXT_CHARS = 200_000
// HTML (and inline images) only for mail newer than this; older mail gets it when opened.
const HTML_DAYS = Number(process.env.HTML_DAYS ?? 30)
const MAX_HTML_CHARS = 700_000 // including inline images
const MAX_INLINE_BYTES = 400_000 // cid: images embedded as data: URLs
const MAX_ATTACHMENT_BYTES = 20_000_000
const CHUNK_BYTES = 2_500_000 // attachment upload pieces (Vercel takes ~4.5 MB per request)
const MAX_REQUEST_BYTES = 3_000_000

if (!KERO_URL || !RELAY_URL || SECRET.length < 32 || ACCOUNTS.length === 0) {
  console.error('[mail-sync] missing KERO_URL, RELAY_URL, mail_sync_secret (>= 32 chars) or mail_accounts')
  process.exit(1)
}

// imapflow may hand dates over as Date objects or as strings (and some are junk).
function firstDate(...values) {
  for (const v of values) {
    const d = v instanceof Date ? v : typeof v === 'string' || typeof v === 'number' ? new Date(v) : null
    if (d && !Number.isNaN(d.getTime())) return d
  }
  return new Date()
}

const log = (...a) => console.log(new Date().toISOString(), '[mail-sync]', ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const errText = (err) => String(err?.message ?? err).slice(0, 300)

// ─── State: per mailbox { uidValidity, lastUid, backfillBelow, backfillDone } ──
let state = {}
try {
  state = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
} catch {
  state = {}
}
const saveState = () => {
  writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(state, null, 2))
  renameSync(`${STATE_FILE}.tmp`, STATE_FILE)
}

// ─── Signed requests to Kero Office ──────────────────────────────────────────────────
function signedHeaders(body) {
  const ts = Math.floor(Date.now() / 1000).toString()
  const sig = createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex')
  return {
    'content-type': 'application/json',
    'x-kero-source': 'mail-sync',
    'x-kero-timestamp': ts,
    'x-kero-signature': sig,
    // the same under the old names, for a relay Worker from before the Kero Office → Kero Office rename
    'x-hive-source': 'mail-sync',
    'x-hive-timestamp': ts,
    'x-hive-signature': sig,
  }
}
async function post(path, payload, base = KERO_URL) {
  const body = JSON.stringify(payload)
  const res = await fetch(`${base}${path}`, { method: 'POST', headers: signedHeaders(body), body })
  if (!res.ok) {
    const err = new Error(`${path} -> HTTP ${res.status}`)
    err.status = res.status
    const retryAfter = Number(res.headers.get('retry-after'))
    if (Number.isFinite(retryAfter) && retryAfter > 0) err.retryAfter = retryAfter // seconds
    throw err
  }
  return res.json()
}
async function get(path, base = KERO_URL) {
  const res = await fetch(`${base}${path}`, { headers: signedHeaders('') })
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`)
  return res.json()
}

// New mail → ingest → Kero Office answers `muse: true` → ask Kero Office to let Muse label it.
// Debounced so a backfill burst becomes one drain loop; each call does up to 20.
let museTimer = null
let museRunning = false
function museSoon(delay = 5_000) {
  if (museTimer || museRunning) return
  museTimer = setTimeout(async () => {
    museTimer = null
    museRunning = true
    try {
      for (let i = 0; i < 30; i++) {
        const r = await post('/api/mail/muse', {})
        if (!r.enabled || !(r.remaining > 0) || !(r.processed > 0)) break
      }
    } catch (err) {
      log(`muse failed: ${errText(err)}`)
    } finally {
      museRunning = false
    }
  }, delay)
}
// Messages now carry HTML, so a batch is split to stay under Vercel's request limit.
function bySize(items, max = MAX_REQUEST_BYTES) {
  const chunks = []
  let cur = []
  let size = 0
  for (const it of items) {
    const n = Buffer.byteLength(JSON.stringify(it))
    if (cur.length && size + n > max) {
      chunks.push(cur)
      cur = []
      size = 0
    }
    cur.push(it)
    size += n
  }
  if (cur.length || chunks.length === 0) chunks.push(cur)
  return chunks
}
// Ingest cooldown: if Kero Office (or its database) is down, do not keep
// re-sending the same batch on every IMAP event / reconnect — that once
// burned ~1.7 GB/day of Vercel traffic retrying against a dead database.
// First failure cools down 15 min, doubling per consecutive failure up to
// 1 h; a 503's Retry-After wins if it asks for longer. Any success clears it.
// Command polling is unaffected.
const INGEST_COOLDOWN_BASE_MS = 15 * 60_000
const INGEST_COOLDOWN_MAX_MS = 60 * 60_000
let ingestCooldownUntil = 0
let ingestFailures = 0
const ingestCoolingDown = () => Date.now() < ingestCooldownUntil
function noteIngestFailure(err) {
  ingestFailures++
  const backoff = Math.min(INGEST_COOLDOWN_BASE_MS * 2 ** (ingestFailures - 1), INGEST_COOLDOWN_MAX_MS)
  const retryAfterMs = err?.status === 503 && err.retryAfter ? err.retryAfter * 1000 : 0
  const wait = Math.max(backoff, retryAfterMs)
  ingestCooldownUntil = Date.now() + wait
  log(`ingest failed (${errText(err)}); cooling down ${Math.round(wait / 60_000)} min before retrying`)
}
async function ingest(payload) {
  if (ingestCoolingDown()) throw new Error('ingest cooling down after a failure; not re-sending yet')
  let res = null
  try {
    for (const messages of bySize(payload.messages ?? [])) {
      res = await post('/api/mail/ingest', { ...payload, messages })
      if (res?.muse) museSoon()
    }
  } catch (err) {
    noteIngestFailure(err)
    throw err
  }
  ingestFailures = 0
  ingestCooldownUntil = 0
  return res
}

// ─── Message helpers ──────────────────────────────────────────────────────────
function parseHeaders(buf) {
  const out = {}
  if (!buf) return out
  const text = buf.toString('utf8').replace(/\r?\n[ \t]+/g, ' ')
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim()
  }
  return out
}

function walk(node, fn) {
  if (!node) return
  fn(node)
  for (const child of node.childNodes ?? []) walk(child, fn)
}

const decodedSize = (n) => Math.round((n.size ?? 0) * ((n.encoding ?? '').toLowerCase() === 'base64' ? 0.75 : 1))

// What a message is made of, from BODYSTRUCTURE alone (nothing downloaded).
function describeParts(bodyStructure) {
  let textPart = null
  let htmlPart = null
  const attachments = []
  const inline = []
  walk(bodyStructure, (n) => {
    const type = String(n.type ?? '').toLowerCase()
    if (n.childNodes?.length || type.startsWith('multipart/')) return
    const part = n.part ?? '1'
    const disp = String(n.disposition ?? '').toLowerCase()
    const filename = n.dispositionParameters?.filename || n.parameters?.name || null
    if (!filename && disp !== 'attachment') {
      if (type === 'text/plain' && !textPart) return void (textPart = part)
      if (type === 'text/html' && !htmlPart) return void (htmlPart = part)
    }
    const cid = n.id ? String(n.id).replace(/^<|>$/g, '') : null
    if (cid && type.startsWith('image/') && disp !== 'attachment') inline.push({ part, cid, mime: type, size: decodedSize(n) })
    if (filename || disp === 'attachment' || !type.startsWith('text/')) {
      attachments.push({
        part,
        filename: String(filename || `附件 ${part}`).slice(0, 200),
        mime: type || 'application/octet-stream',
        size: decodedSize(n),
        inline: Boolean(cid) && disp !== 'attachment',
      })
    }
  })
  return { textPart, htmlPart, attachments: attachments.slice(0, 50), inline }
}

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", bull: '•', middot: '·', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', zwnj: '', zwj: '', shy: '' }
const decodeEntities = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return m
      if (code === 0xa0) return ' '
      if (code === 0x200c || code === 0x200b || code === 0xad || code === 0x34f) return ''
      return String.fromCodePoint(code)
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })

const htmlToText = (html) =>
  decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|head|title)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/\s+/g, ' ') // source newlines mean nothing in HTML
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|table|blockquote|section|article)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '• ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[​-‍⁠﻿͏­]/g, '')
    .replace(/[ \t ]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

async function streamToBuffer(stream) {
  const chunks = []
  for await (const c of stream) chunks.push(c)
  return Buffer.concat(chunks)
}

async function downloadPart(client, uid, part, maxBytes) {
  const { meta, content } = await client.download(String(uid), part, { uid: true, maxBytes })
  return { meta, buf: await streamToBuffer(content) }
}

// HTML as sent; cid: images (logos, inline photos) embedded so Kero Office can show
// them without another trip to the mailbox. Scripts are removed where the mail is shown
// (components/mail/MailBody parses it, and the frame allows no scripts).
async function prepareHtml(client, uid, raw, inline) {
  let html = raw
  if (html.length > MAX_HTML_CHARS) return null
  let budget = MAX_INLINE_BYTES
  for (const img of inline) {
    if (!html.includes(`cid:${img.cid}`) || img.size > budget) continue
    const { buf } = await downloadPart(client, uid, img.part, budget + 1).catch(() => ({ buf: null }))
    if (!buf || buf.length > budget) continue
    budget -= buf.length
    html = html.split(`cid:${img.cid}`).join(`data:${img.mime};base64,${buf.toString('base64')}`)
  }
  return html.length <= MAX_HTML_CHARS ? html : null
}

// Text (never attachments), plus the HTML when asked; attachment list always.
async function fetchBody(client, uid, bodyStructure, withHtml) {
  const d = describeParts(bodyStructure)
  let text = null
  let html = null
  if (d.textPart) text = (await downloadPart(client, uid, d.textPart, 2_000_000)).buf.toString('utf8')
  if (d.htmlPart && (withHtml || !text)) {
    const raw = (await downloadPart(client, uid, d.htmlPart, 2_000_000)).buf.toString('utf8')
    if (!text) text = htmlToText(raw)
    if (withHtml) html = await prepareHtml(client, uid, raw, d.inline).catch(() => null)
  }
  return { text: text === null ? null : text.slice(0, MAX_TEXT_CHARS), html, attachments: d.attachments, rich: withHtml }
}

function toPayload(msg, folder, mailbox, uidValidity, body, hasBody) {
  const env = msg.envelope ?? {}
  const h = parseHeaders(msg.headers)
  const refs = (h['references'] ?? '').split(/\s+/).filter(Boolean)
  const from = env.from?.[0] ?? env.sender?.[0] ?? {}
  return {
    messageId: env.messageId ?? `<uid-${uidValidity}-${msg.uid}@${mailbox}>`,
    inReplyTo: env.inReplyTo ?? null,
    references: refs,
    from: { address: from.address ?? 'unknown', name: from.name || null },
    to: (env.to ?? []).map((t) => t.address).filter(Boolean),
    subject: env.subject ?? '',
    text: body?.text ?? null,
    html: body?.html ?? null,
    attachments: body?.attachments ?? describeParts(msg.bodyStructure).attachments,
    rich: body?.rich === true,
    hasBody,
    receivedAt: firstDate(env.date, msg.internalDate).toISOString(),
    listUnsubscribe: h['list-unsubscribe'] ?? null,
    listUnsubscribePost: h['list-unsubscribe-post'] ?? null,
    folder,
    category: gmailCategory(msg),
    seen: msg.flags?.has('\\Seen') ?? false,
    flagged: msg.flags?.has('\\Flagged') ?? false,
    imap: { mailbox, uid: msg.uid, uidValidity },
  }
}

// Gmail's own tab classification, from X-GM-LABELS (\Category Promotions etc.).
// Yahoo has no equivalent; there the server-side sender/List-Unsubscribe rules decide.
function gmailCategory(msg) {
  for (const l of msg.gmailLabels ?? []) {
    const m = /^\\Category (\w+)$/.exec(String(l))
    if (m) return m[1].toLowerCase() // personal | social | promotions | updates | forums
  }
  return null
}

const FETCH_QUERY = {
  uid: true,
  envelope: true,
  flags: true,
  internalDate: true,
  bodyStructure: true,
  headers: ['references', 'list-unsubscribe', 'list-unsubscribe-post'],
}
// X-GM-LABELS only exists on Gmail; asking Yahoo for it would fail the fetch.
const fetchQuery = (kind) => (kind === 'gmail' ? { ...FETCH_QUERY, gmailLabels: true } : FETCH_QUERY)

// ─── One account: one IMAP connection, all work serialised through a queue ────
const errors = new Map() // address -> last error (for the heartbeat)
const workers = new Map() // address -> worker

function startAccount(acct) {
  const address = acct.address.toLowerCase()
  const key = (mailbox) => `${address}|${mailbox}`
  let client = null
  const folders = { inbox: 'INBOX' } // + sent, junk, trash, archive paths
  let backoff = 5_000
  let retryTimer = null
  let backfillRunning = false

  // One task at a time on this connection. Things Jason is waiting for in Kero Office
  // (open a message, fetch an attachment, send a reply) jump the line, ahead
  // of backfill steps.
  const tasks = []
  let running = false
  const enqueue = (fn, urgent = false) => {
    const p = new Promise((resolve, reject) => {
      const task = { fn, resolve, reject }
      if (urgent) tasks.unshift(task)
      else tasks.push(task)
      pump()
    })
    p.catch(() => {}) // already logged in pump(); callers that await still see the error
    return p
  }
  async function pump() {
    if (running) return
    running = true
    while (tasks.length) {
      const t = tasks.shift()
      try {
        t.resolve(await t.fn())
      } catch (err) {
        errors.set(address, errText(err))
        log(`${address}: ${errors.get(address)}`)
        t.reject(err)
      }
    }
    running = false
  }

  // Run fn with `path` selected, then go back to INBOX so IDLE keeps watching it.
  async function inMailbox(path, fn) {
    const lock = await client.getMailboxLock(path)
    try {
      return await fn(client.mailbox)
    } finally {
      lock.release()
      if (path !== 'INBOX' && client.usable) await client.mailboxOpen('INBOX').catch(() => {})
    }
  }

  function boxState(path, box) {
    const s = state[key(path)]
    if (s && s.uidValidity === String(box.uidValidity)) return s
    // First run, or the server reset UIDs: start over for this mailbox.
    const fresh = { uidValidity: String(box.uidValidity), lastUid: 0, backfillBelow: null, backfillDone: false }
    state[key(path)] = fresh
    return fresh
  }

  // New mail since lastUid, with bodies.
  async function syncNew(folder) {
    if (ingestCoolingDown()) return
    const path = folders[folder]
    if (!path) return
    await inMailbox(path, async (box) => {
      const s = boxState(path, box)
      if (s.lastUid === 0) {
        // Nothing synced yet: remember where "now" is; the backfill covers the past.
        s.lastUid = Math.max(0, Number(box.uidNext ?? 1) - 1)
        s.backfillBelow = s.lastUid + 1
        saveState()
        return
      }
      const batch = []
      for await (const msg of client.fetch(`${s.lastUid + 1}:*`, fetchQuery(acct.kind), { uid: true })) {
        if (msg.uid > s.lastUid) batch.push(msg)
      }
      for (let i = 0; i < batch.length; i += BATCH) {
        const slice = batch.slice(i, i + BATCH)
        const messages = []
        for (const msg of slice) {
          // Junk: metadata only. No body download, no HTML, no inline images;
          // hasBody=false makes Kero Office fetch it on demand if ever opened.
          const body = folder === 'junk' ? null : await fetchBody(client, msg.uid, msg.bodyStructure, true).catch(() => null)
          messages.push(toPayload(msg, folder, path, s.uidValidity, body, folder !== 'junk'))
        }
        await ingest({ account: { kind: acct.kind, address }, messages })
        s.lastUid = Math.max(s.lastUid, ...slice.map((m) => m.uid))
        saveState()
      }
      if (batch.length) log(`${address} ${folder}: +${batch.length}`)
    })
  }

  // One step of history backfill, newest first. Returns true when there is more.
  async function backfillStep(folder) {
    if (ingestCoolingDown()) return false
    const path = folders[folder]
    if (!path) return false
    return inMailbox(path, async (box) => {
      const s = boxState(path, box)
      if (s.backfillDone || s.backfillBelow === null) return false
      const top = s.backfillBelow - 1
      if (top < 1) {
        s.backfillDone = true
        saveState()
        return false
      }
      const from = Math.max(1, top - BATCH * 5 + 1)
      const msgs = []
      for await (const msg of client.fetch(`${from}:${top}`, fetchQuery(acct.kind), { uid: true })) msgs.push(msg)
      msgs.sort((a, b) => b.uid - a.uid)
      const cutoff = Date.now() - BODY_DAYS * 86_400_000
      const htmlCutoff = Date.now() - HTML_DAYS * 86_400_000
      for (let i = 0; i < msgs.length; i += BATCH) {
        const slice = msgs.slice(i, i + BATCH)
        const messages = []
        for (const msg of slice) {
          const at = msg.internalDate?.getTime?.() ?? 0
          const recent = at >= cutoff && folder !== 'junk' // never backfill junk bodies
          const body = recent ? await fetchBody(client, msg.uid, msg.bodyStructure, at >= htmlCutoff).catch(() => null) : null
          messages.push(toPayload(msg, folder, path, s.uidValidity, body, recent))
        }
        await ingest({ account: { kind: acct.kind, address }, messages })
      }
      s.backfillBelow = from
      if (from <= 1) s.backfillDone = true
      saveState()
      if (msgs.length) log(`${address} ${folder}: backfilled ${msgs.length}, below uid ${from}`)
      return !s.backfillDone
    })
  }

  async function runBackfill() {
    if (backfillRunning || ingestCoolingDown()) return
    backfillRunning = true
    try {
      for (const folder of ['inbox', 'sent', 'junk']) {
        // One step at a time through the queue, so new mail and commands never wait behind it.
        while (client?.usable && (await enqueue(() => backfillStep(folder)))) await sleep(500)
      }
      const done = ['inbox', 'sent', 'junk'].every((f) => !folders[f] || state[key(folders[f])]?.backfillDone)
      if (done) {
        await ingest({ account: { kind: acct.kind, address }, messages: [], backfillDone: true })
        log(`${address}: history backfill complete`)
      }
    } catch (err) {
      log(`${address}: backfill paused: ${errText(err)}`)
    } finally {
      backfillRunning = false
    }
  }

  // Kero Office → SMTP: a reply Jason approved in Kero Office (send_mail). Sent with the same
  // app password; Gmail files it in Sent itself, other providers get a copy.
  async function sendMail(d) {
    if (!d || !Array.isArray(d.to) || d.to.length === 0 || !d.body) throw new Error('bad draft')
    const host = acct.smtpHost ?? (acct.kind === 'gmail' ? 'smtp.gmail.com' : acct.kind === 'yahoo' ? 'smtp.mail.yahoo.com' : null)
    if (!host) throw new Error('no SMTP host for this account (set smtpHost)')
    const raw = await new Promise((resolve, reject) =>
      new MailComposer({
        from: { name: d.fromName || '', address },
        to: d.to,
        subject: d.subject,
        text: d.body,
        inReplyTo: d.inReplyTo,
        references: d.references,
      })
        .compile()
        .build((err, msg) => (err ? reject(err) : resolve(msg))),
    )
    const transport = nodemailer.createTransport({
      host,
      port: acct.smtpPort ?? 465,
      secure: (acct.smtpPort ?? 465) === 465,
      auth: { user: acct.user ?? address, pass: acct.pass },
    })
    try {
      await transport.sendMail({ envelope: { from: address, to: d.to }, raw })
    } finally {
      transport.close()
    }
    if (acct.kind !== 'gmail' && folders.sent && client?.usable) {
      await client.append(folders.sent, raw, ['\\Seen']).catch((err) => log(`${address}: copy to Sent failed: ${errText(err)}`))
    }
    log(`${address}: sent a reply to ${d.to.join(', ')}`)
    return {}
  }

  // Kero Office → IMAP
  async function applyCommand(cmd) {
    return inMailbox(cmd.mailbox, async (box) => {
      if (String(box.uidValidity) !== cmd.uidValidity) throw new Error('mailbox UIDs changed; resync needed')
      const uid = String(cmd.uid)
      switch (cmd.kind) {
        case 'mark_read':
          await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true })
          return {}
        case 'mark_unread':
          await client.messageFlagsRemove(uid, ['\\Seen'], { uid: true })
          return {}
        case 'star':
          await client.messageFlagsAdd(uid, ['\\Flagged'], { uid: true })
          return {}
        case 'unstar':
          await client.messageFlagsRemove(uid, ['\\Flagged'], { uid: true })
          return {}
        case 'trash':
          if (!folders.trash) throw new Error('no Trash folder')
          await client.messageMove(uid, folders.trash, { uid: true })
          return {}
        case 'archive':
          if (!folders.archive) throw new Error('no Archive folder')
          await client.messageMove(uid, folders.archive, { uid: true })
          return {}
        case 'fetch_body': {
          // Opened in Kero Office: full text, HTML and attachment list.
          const msg = await client.fetchOne(uid, { uid: true, bodyStructure: true }, { uid: true })
          if (!msg) throw new Error('message not found')
          const body = await fetchBody(client, msg.uid, msg.bodyStructure, true)
          return { body: { text: body.text ?? '', html: body.html, attachments: body.attachments } }
        }
        case 'fetch_attachment': {
          // Bytes go straight to Kero Office in pieces; the command result only says it worked.
          if (!cmd.arg) throw new Error('no part')
          const { meta, buf } = await downloadPart(client, uid, cmd.arg, MAX_ATTACHMENT_BYTES + 1)
          if (buf.length > MAX_ATTACHMENT_BYTES) throw new Error('too large')
          const total = Math.max(1, Math.ceil(buf.length / CHUNK_BYTES))
          for (let seq = 0; seq < total; seq++) {
            await post('/api/mail/attachments', {
              command: cmd.id,
              part: cmd.arg,
              seq,
              total,
              mime: meta?.contentType ?? null,
              filename: meta?.filename ?? null,
              data: buf.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES).toString('base64'),
            })
          }
          return {}
        }
        default:
          throw new Error(`unknown command ${cmd.kind}`)
      }
    })
  }

  async function connect() {
    client = new ImapFlow({
      host: acct.host,
      port: acct.port ?? 993,
      secure: true,
      auth: { user: acct.user ?? acct.address, pass: acct.pass },
      logger: false,
    })
    client.on('exists', (data) => {
      if (data.path === 'INBOX') enqueue(() => syncNew('inbox'))
    })
    // Read / star changed in Gmail or Yahoo itself.
    client.on('flags', (data) => {
      if (!data.uid || !data.flags) return
      ingest({
        account: { kind: acct.kind, address },
        messages: [],
        flagUpdates: [
          { mailbox: data.path, uid: data.uid, seen: data.flags.has('\\Seen'), flagged: data.flags.has('\\Flagged') },
        ],
      }).catch((err) => log(`${address}: flag update failed: ${errText(err)}`))
    })
    client.on('close', () => scheduleReconnect())
    client.on('error', (err) => errors.set(address, errText(err)))

    await client.connect()
    for (const box of await client.list()) {
      if (box.specialUse === '\\Sent') folders.sent = box.path
      if (box.specialUse === '\\Junk') folders.junk = box.path
      if (box.specialUse === '\\Trash') folders.trash = box.path
      // Gmail archives by moving to All Mail; other providers usually have \Archive.
      if (box.specialUse === '\\Archive' || (acct.kind === 'gmail' && box.specialUse === '\\All')) {
        folders.archive = box.path
      }
    }
    await client.mailboxOpen('INBOX')
    backoff = 5_000
    errors.delete(address)
    log(`${address}: connected`)

    await enqueue(() => syncNew('inbox'))
    await enqueue(() => syncNew('sent'))
    await enqueue(() => syncNew('junk'))
    runBackfill()
  }

  function scheduleReconnect() {
    if (retryTimer) return
    log(`${address}: reconnecting in ${backoff / 1000}s`)
    retryTimer = setTimeout(() => {
      retryTimer = null
      reconnect()
    }, backoff)
    backoff = Math.min(backoff * 2, 5 * 60_000)
  }

  async function reconnect() {
    try {
      await connect()
    } catch (err) {
      errors.set(address, errText(err))
      log(`${address}: connect failed: ${errors.get(address)}`)
      scheduleReconnect()
    }
  }

  workers.set(address, {
    run: (cmd) => {
      if (cmd.kind !== 'send_mail') return enqueue(() => applyCommand(cmd), true)
      // Never send the same reply twice, even if reporting the result to Kero Office failed.
      if (sentReplies.has(cmd.id)) return Promise.resolve({})
      return enqueue(async () => {
        const out = await sendMail(cmd.draft)
        sentReplies.add(cmd.id)
        return out
      }, true)
    },
    checkOtherFolders: () => {
      if (!client?.usable) return
      enqueue(() => syncNew('sent'))
    },
    checkJunk: () => {
      if (!client?.usable) return
      enqueue(() => syncNew('junk'))
    },
  })
  reconnect()
}

// ─── Kero Office → IMAP command loop ─────────────────────────────────────────────────
// Ask the relay every 10 s whether Kero Office queued anything (no database touched);
// only then, or every 15 min as a safety net, ask Kero Office itself.
let polling = false
let lastHandledSignal = 0
let lastFullCheck = 0
async function pollCommands() {
  if (polling) return
  polling = true
  try {
    const { pendingAt } = await get('/signal', RELAY_URL)
    const due = Date.now() - lastFullCheck > FULL_COMMAND_CHECK_MS
    if (!(pendingAt > lastHandledSignal) && !due) return
    lastFullCheck = Date.now()
    if (due) museSoon(0) // safety net: anything Muse has not seen yet

    const { commands } = await get('/api/mail/commands')
    lastHandledSignal = Math.max(lastHandledSignal, pendingAt ?? 0)
    if (!commands?.length) return
    // Each mailbox works through its own commands; mailboxes run side by side,
    // so a busy Gmail never holds up Yahoo.
    const byAccount = new Map()
    for (const cmd of commands) byAccount.set(cmd.address, [...(byAccount.get(cmd.address) ?? []), cmd])
    const results = []
    await Promise.all(
      Array.from(byAccount.entries()).map(async ([address, cmds]) => {
        const w = workers.get(address)
        for (const cmd of cmds) {
          if (!w) {
            results.push({ id: cmd.id, ok: false, error: 'account not configured in mail-sync' })
            continue
          }
          try {
            const out = await w.run(cmd)
            results.push({ id: cmd.id, ok: true, ...(out?.body ? { body: out.body } : {}) })
          } catch (err) {
            results.push({ id: cmd.id, ok: false, error: errText(err) })
          }
        }
      }),
    )
    for (const part of bySize(results)) await post('/api/mail/commands', { results: part })
    log(`commands: ${results.filter((r) => r.ok).length} ok, ${results.filter((r) => !r.ok).length} failed`)
  } catch (err) {
    log(`command poll failed: ${errText(err)}`)
  } finally {
    polling = false
  }
}

// ─── Heartbeat ────────────────────────────────────────────────────────────────
async function heartbeat() {
  try {
    await post(
      '/heartbeat',
      {
        accounts: ACCOUNTS.map((a) => ({
          address: a.address.toLowerCase(),
          error: errors.get(a.address.toLowerCase()) ?? null,
        })),
      },
      RELAY_URL,
    )
  } catch (err) {
    log(`heartbeat failed: ${errText(err)}`)
  }
}

for (const acct of ACCOUNTS) startAccount(acct)
heartbeat()
setInterval(heartbeat, HEARTBEAT_MS)
setInterval(pollCommands, SIGNAL_POLL_MS)
setInterval(() => workers.forEach((w) => w.checkOtherFolders()), OTHER_FOLDERS_MS)
setInterval(() => workers.forEach((w) => w.checkJunk()), JUNK_CHECK_MS)

