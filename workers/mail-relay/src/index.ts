// kero-mail-relay: a tiny Cloudflare Worker between mail-sync (NAS) and Kero Office.
//
// Kero Office's Neon database is billed by the hours it is awake and sleeps after 5
// idle minutes. If mail-sync polled Kero Office every 10 s and posted a heartbeat
// every minute, the database would never sleep. So:
//
//   mail-sync ──heartbeat (5 min)──▶ relay KV
//   mail-sync ──"anything to do?" (10 s)──▶ relay KV   (cheap, no database)
//   Kero Office ──"there is work"──▶ relay KV  (only when you act in Kero Office)
//   mail-sync ──only then──▶ Kero Office /api/mail/commands  (wakes the database)
//
// It also watches from outside the NAS (cron, every 5 min). The NAS is allowed
// to sleep (e.g. overnight), so silence alone is normal: mail-sync catches up
// when it wakes. Emails go out only when
//   - mail-sync is running but a mailbox keeps failing (e.g. a revoked app
//     password) for ERROR_MINUTES, and once more when it recovers, or
//   - nothing has synced for QUIET_HOURS (default 48 h), once.
//
// Every request is HMAC-SHA256 signed: x-kero-source / x-kero-timestamp /
// x-kero-signature (or the older x-hive-* names) over `${timestamp}.${body}` (empty body for GET), the same
// scheme as Kero Office's lib/mail/signature.ts.

import { EmailMessage } from 'cloudflare:email'

interface Env {
  RELAY: KVNamespace
  ALERT: SendEmail
  ALERT_FROM: string
  ALERT_TO: string
  ERROR_MINUTES: string
  QUIET_HOURS: string
  MAIL_SYNC_SECRET: string
  KERO_RELAY_SECRET?: string
  HIVE_RELAY_SECRET?: string // old name of KERO_RELAY_SECRET
  AI?: Ai // Workers AI (free daily allocation), for Kero Office's mail labelling
  AI_MODEL?: string
  KERO_URL?: string // Kero Office, for the hourly revenue sync
  HIVE_URL?: string // old name of KERO_URL
  REVENUE_CRON_SECRET?: string
}

const DEFAULT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'

// Shape of Kero Office's answer (lib/mail/muse.ts validates it again).
const VERDICTS_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          i: { type: 'integer' },
          labels: { type: 'array', items: { type: 'string' } },
          importance: { type: 'integer' },
          summary: { type: 'string' },
          custom: { type: 'array', items: { type: 'string' } }, // Jason's own categories that fit
        },
        required: ['i', 'labels', 'importance', 'summary'],
      },
    },
  },
  required: ['results'],
}

// Models Kero Office may ask for by name (the animals used to pick one each; since 2026-12-07 they run on Jason's Claude). All are
// open-weight models hosted by Cloudflare that run on the free daily
// allocation. Anything else, or a model that fails, falls back to AI_MODEL.
const ALLOWED_MODELS = new Set([
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/openai/gpt-oss-120b',
  '@cf/openai/gpt-oss-20b',
  '@cf/qwen/qwen2.5-coder-32b-instruct',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/ibm-granite/granite-4.0-h-micro',
])

/** The answer text, whichever shape this model replies in; reasoning is dropped. */
function answerOf(out: any): string {
  let r: unknown = out?.response ?? out?.choices?.[0]?.message?.content ?? out?.output_text
  if (r == null && Array.isArray(out?.output)) {
    r = out.output
      .filter((o: any) => o?.type === 'message')
      .flatMap((o: any) => (Array.isArray(o?.content) ? o.content : []))
      .map((c: any) => (typeof c?.text === 'string' ? c.text : ''))
      .join('')
  }
  if (r == null) return ''
  const text = typeof r === 'string' ? r : JSON.stringify(r)
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
}

// Kero Office → relay: run a prompt on an open-source model on Workers AI (mail
// labels and summaries, reply drafts, Kero Office tasks). Kero Office sends the
// prompt and may name a model; the relay only runs it.
async function classify(env: Env, body: string): Promise<Response> {
  if (!env.AI) return json({ error: 'Workers AI binding missing (redeploy the relay)' }, 501)
  let messages: Array<{ role: string; content: string }>
  let structured = true // label / summary verdicts; 'text' for reply drafts and tasks
  let wanted: string | null = null
  try {
    const parsed = JSON.parse(body) as { messages?: unknown; format?: unknown; model?: unknown }
    structured = parsed.format !== 'text'
    if (typeof parsed.model === 'string' && ALLOWED_MODELS.has(parsed.model)) wanted = parsed.model
    messages = (Array.isArray(parsed.messages) ? parsed.messages : [])
      .filter((m: any) => m && typeof m.role === 'string' && typeof m.content === 'string')
      .slice(0, 4)
  } catch {
    return json({ error: 'Bad JSON' }, 400)
  }
  if (messages.length === 0) return json({ error: 'No messages' }, 400)
  const fallback = env.AI_MODEL || DEFAULT_MODEL
  const ai = env.AI as unknown as { run: (model: string, input: unknown) => Promise<any> }
  const run = (model: string, structured: boolean) =>
    ai.run(model, {
      messages,
      max_tokens: 2048,
      temperature: 0.2,
      // reasoning models: think briefly, the jobs here are small
      ...(model.includes('gpt-oss') ? { reasoning: { effort: 'low' } } : {}),
      ...(structured ? { response_format: { type: 'json_schema', json_schema: VERDICTS_SCHEMA } } : {}),
    })
  const attempt = async (model: string): Promise<string> => {
    let out: any
    try {
      out = await run(model, structured)
    } catch (err) {
      if (!structured) throw err
      out = await run(model, false) // this model may not do JSON mode
    }
    const text = answerOf(out)
    if (!text) throw new Error(`${model} returned no text`)
    return text
  }
  try {
    if (wanted && wanted !== fallback) {
      try {
        return json({ text: await attempt(wanted), model: wanted })
      } catch (err) {
        // not available on this plan, retired, or it failed: use the default model
        console.error('[relay] model failed, falling back', wanted, String((err as Error)?.message ?? err).slice(0, 200))
      }
    }
    return json({ text: await attempt(fallback), model: fallback, ...(wanted && wanted !== fallback ? { fellBack: wanted } : {}) })
  } catch (err) {
    // e.g. the free daily allocation is used up: Kero Office tries again later.
    console.error('classify failed:', err) // details stay in the Worker log, not in the reply
    return json({ error: 'AI request failed' }, 502)
  }
}

// Kero Office → relay: read a class schedule (上传课表, lib/school/import.ts). A screenshot goes to an open vision
// model; a PDF is turned into text (Workers AI Markdown conversion) and read by AI_MODEL. Kero Office sends the
// prompt and checks every class again; the relay only runs the model. Free daily allocation, like /classify.
const VISION_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct'
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MAX_VISION_BODY = 8_000_000

async function vision(env: Env, body: string): Promise<Response> {
  if (!env.AI) return json({ error: 'Workers AI binding missing (redeploy the relay)' }, 501)
  let mime = ''
  let data = ''
  let prompt = ''
  try {
    const p = JSON.parse(body) as { mime?: unknown; data?: unknown; prompt?: unknown }
    mime = typeof p.mime === 'string' ? p.mime : ''
    data = typeof p.data === 'string' ? p.data : ''
    prompt = typeof p.prompt === 'string' ? p.prompt.slice(0, 6000) : ''
  } catch {
    return json({ error: 'Bad JSON' }, 400)
  }
  if (!data || !prompt || (mime !== 'application/pdf' && !IMAGE_MIMES.has(mime))) return json({ error: 'Bad request' }, 400)
  const ai = env.AI as unknown as {
    run: (model: string, input: unknown) => Promise<any>
    toMarkdown: (doc: { name: string; blob: Blob }) => Promise<{ format: string; data?: string; error?: string }>
  }
  const bytes = () => Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  // A document as text, then the text model reads it.
  const viaText = async (name: string): Promise<Response> => {
    const doc = await ai.toMarkdown({ name, blob: new Blob([bytes()], { type: mime }) })
    if (doc.format === 'error' || !doc.data?.trim()) return json({ error: 'Could not read the file' }, 422)
    const model = env.AI_MODEL || DEFAULT_MODEL
    const out = await ai.run(model, {
      messages: [{ role: 'user', content: `${prompt}\n\n--- the schedule, as text ---\n${doc.data.slice(0, 60_000)}` }],
      max_tokens: 3000,
      temperature: 0.1,
    })
    return json({ text: answerOf(out), model })
  }
  try {
    if (mime === 'application/pdf') return await viaText('schedule.pdf')
    try {
      const out = await ai.run(VISION_MODEL, {
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:${mime};base64,${data}` } }] }],
        max_tokens: 3000,
        temperature: 0.1,
      })
      const text = answerOf(out)
      if (text) return json({ text, model: VISION_MODEL })
    } catch (err) {
      console.error('[relay] vision model failed, trying markdown conversion', String((err as Error)?.message ?? err).slice(0, 200))
    }
    return await viaText(`schedule.${mime.split('/')[1]}`)
  } catch (err) {
    console.error('vision failed:', err)
    return json({ error: 'AI request failed' }, 502)
  }
}

type Heartbeat = { at: number; accounts: Array<{ address: string; error: string | null }> }

const MAX_SKEW_SECONDS = 300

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

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** x-kero-* (current), or x-hive-* from senders older than the Hive → Kero Office rename. */
const signed = (req: Request, name: 'source' | 'timestamp' | 'signature') =>
  req.headers.get(`x-kero-${name}`) ?? req.headers.get(`x-hive-${name}`) ?? ''

/** The office's relay secret: KERO_RELAY_SECRET, or HIVE_RELAY_SECRET (its old name) until that is removed. */
const officeSecret = (env: Env) => env.KERO_RELAY_SECRET ?? env.HIVE_RELAY_SECRET ?? ''

async function verify(req: Request, body: string, env: Env): Promise<'mail-sync' | 'kero-office' | null> {
  let source = signed(req, 'source')
  if (source === 'kero-office') source = 'kero-office' // the office's old source name
  const ts = signed(req, 'timestamp')
  const sig = signed(req, 'signature')
  const secret = source === 'mail-sync' ? env.MAIL_SYNC_SECRET : source === 'kero-office' ? officeSecret(env) : ''
  if (!secret || secret.length < 32) return null
  const t = Number(ts)
  if (!Number.isInteger(t) || Math.abs(Date.now() / 1000 - t) > MAX_SKEW_SECONDS) return null
  if (!safeEqual(sig, await hmacHex(secret, `${ts}.${body}`))) return null
  return source as 'mail-sync' | 'kero-office'
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

/**
 * POST {KERO_URL}/api/revenue/cron, signed with REVENUE_CRON_SECRET (source "revenue-cron").
 * It only starts Kero Office's read-only Stripe / RevenueCat sync; the answer carries no figures.
 * Skipped quietly until both KERO_URL and the secret are set.
 */
async function revenueSync(env: Env): Promise<void> {
  let base = env.KERO_URL ?? env.HIVE_URL ?? ''
  while (base.endsWith('/')) base = base.slice(0, -1)
  const secret = env.REVENUE_CRON_SECRET ?? ''
  if (!base.startsWith('https://') || secret.length < 32) return
  const body = '{}'
  const ts = String(Math.floor(Date.now() / 1000))
  try {
    await fetch(`${base}/api/revenue/cron`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-kero-source': 'revenue-cron',
        'x-kero-timestamp': ts,
        'x-kero-signature': await hmacHex(secret, `${ts}.${body}`),
      },
      body,
      signal: AbortSignal.timeout(60_000),
    })
  } catch {
    // the page also syncs on its own when its data is over an hour old
  }
}

async function sendAlert(env: Env, subject: string, text: string) {
  const id = `<${crypto.randomUUID()}@${env.ALERT_FROM.split('@')[1] ?? 'localhost'}>`
  const raw = [
    `From: Kero Office <${env.ALERT_FROM}>`,
    `To: ${env.ALERT_TO}`,
    `Subject: ${subject}`,
    `Message-ID: ${id}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    text,
  ].join('\r\n')
  await env.ALERT.send(new EmailMessage(env.ALERT_FROM, env.ALERT_TO, raw))
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    const body = req.method === 'GET' ? '' : await req.text()
    if (body.length > (url.pathname === '/vision' ? MAX_VISION_BODY : url.pathname === '/classify' ? 200_000 : 20_000)) return json({ error: 'Too large' }, 413)
    const source = await verify(req, body, env)
    if (!source) return json({ error: 'Unauthorized' }, 401)

    // mail-sync → relay: heartbeat with each mailbox's last error
    if (url.pathname === '/heartbeat' && req.method === 'POST' && source === 'mail-sync') {
      let accounts: Heartbeat['accounts'] = []
      try {
        const parsed = JSON.parse(body) as { accounts?: Heartbeat['accounts'] }
        accounts = Array.isArray(parsed.accounts) ? parsed.accounts.slice(0, 20) : []
      } catch {}
      await env.RELAY.put('heartbeat', JSON.stringify({ at: Date.now(), accounts } satisfies Heartbeat))
      return json({ ok: true })
    }

    // mail-sync → relay: is there Kero Office-side work? (no database involved)
    if (url.pathname === '/signal' && req.method === 'GET' && source === 'mail-sync') {
      return json({ pendingAt: Number((await env.RELAY.get('pendingAt')) ?? 0) })
    }

    // Kero Office → relay: you queued commands
    if (url.pathname === '/signal' && req.method === 'POST' && source === 'kero-office') {
      await env.RELAY.put('pendingAt', String(Date.now()))
      return json({ ok: true })
    }

    if (url.pathname === '/classify' && req.method === 'POST' && source === 'kero-office') return classify(env, body)
    if (url.pathname === '/vision' && req.method === 'POST' && source === 'kero-office') return vision(env, body)

    // Kero Office → relay: status for the Ops page
    if (url.pathname === '/status' && req.method === 'GET' && source === 'kero-office') {
      return json({
        heartbeat: JSON.parse((await env.RELAY.get('heartbeat')) ?? 'null'),
        alerting: ((await env.RELAY.get('alerting')) ?? '0') !== '0',
      })
    }

    return json({ error: 'Not found' }, 404)
  },

  // Outside watchdog (see the top of this file for when it emails).
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    // Once an hour (the first 5-minute tick): ask Kero Office to sync the 收入看板.
    if (new Date(event.scheduledTime).getUTCMinutes() < 5) ctx.waitUntil(revenueSync(env))
    const hb = JSON.parse((await env.RELAY.get('heartbeat')) ?? 'null') as Heartbeat | null
    const now = Date.now()
    const errorMs = Number(env.ERROR_MINUTES || 15) * 60_000
    const quietMs = Number(env.QUIET_HOURS || 48) * 3_600_000
    const alerting = (await env.RELAY.get('alerting')) ?? '0' // 0 | error | quiet

    // A heartbeat comes every 5 min while mail-sync runs; allow a few misses.
    if (!hb || now - hb.at >= 15 * 60_000) {
      // NAS asleep or off: fine. Only speak up after a long silence.
      if (hb && alerting !== 'quiet' && now - hb.at > quietMs) {
        await sendAlert(
          env,
          'Kero Office: Gmail / Yahoo 已经两天没同步了',
          `mail-sync 最后一次心跳是 ${new Date(hb.at).toISOString()}。NAS 关着的话不用管，开机后会自动补上；` +
            `如果 NAS 一直开着，可能是 Docker 容器停了。support@ 不受影响。`,
        )
        await env.RELAY.put('alerting', 'quiet')
      }
      return
    }

    if (alerting === 'quiet') await env.RELAY.put('alerting', '0') // back after a long silence: no email needed

    const failing = hb.accounts.filter((a) => a.error)
    if (failing.length === 0) {
      await env.RELAY.delete('errorSince')
      if (alerting === 'error') {
        await sendAlert(env, 'Kero Office: 邮箱同步已恢复', '之前连不上的邮箱现在正常了，同步会从中断的地方继续。')
        await env.RELAY.put('alerting', '0')
      }
      return
    }

    const since = Number((await env.RELAY.get('errorSince')) ?? 0)
    if (!since) {
      await env.RELAY.put('errorSince', String(now))
      return
    }
    if (alerting !== 'error' && now - since >= errorMs) {
      const lines = failing.map((a) => `- ${a.address}: ${String(a.error).slice(0, 200)}`).join('\n')
      await sendAlert(
        env,
        'Kero Office: 有邮箱连不上',
        `mail-sync 在运行，但下面的邮箱已经连续 ${env.ERROR_MINUTES || 15} 分钟连不上：\n${lines}\n\n` +
          `最常见的原因是 app password 被作废。重新生成一个，填进 NAS 上的 secrets/mail_accounts.json，再重启容器。`,
      )
      await env.RELAY.put('alerting', 'error')
    }
  },
}
