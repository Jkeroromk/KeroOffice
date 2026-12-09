#!/usr/bin/env node
// Kero Engine: the animals of Kero Office on your own Claude (Claude Code, headless, on this computer).
//
//   node engine/kero-engine.mjs            run (Ctrl+C to stop)
//   node engine/kero-engine.mjs --once     claim and answer what is queued, then exit (for testing)
//   node engine/kero-engine.mjs --check    ask Claude one tiny question and say whether it is signed in, then exit
//
// Every POLL_MS it asks the office for tasks you gave an animal (its room's task box, or @ in the 会议室), runs Claude
// with that animal's role and the read-only data the office hands over, and posts the answer back. While it runs the
// office queues tasks here; when it stops, the office answers with its own models again.
//
// It also keeps a private journal on this computer (never uploaded): <brain>/journal/YYYY-MM-DD.md, one entry per
// task, and reads <brain>/me.md (your own notes on how you like things done) into every animal's role. This is the
// start of the manager learning how you decide. The brain folder is yours: edit or delete anything in it.
//
// Config: ~/.kero/engine.json (or the same names as environment variables):
//   { "url": "https://<your office>", "token": "kero_…", "brain": "~/KeroBrain", "model": "", "claude": "claude" }
//   token: your own engine key, made on <your office>/engine (it only reaches your own tasks).
// KERO_HEALTH_FILE (optional, set in the Docker image): after each poll the engine writes there whether the office and
// Claude answered, for the container's health check. See engine/Dockerfile and engine/README.md (NAS).
// No dependencies: Node 18+ and Claude Code (signed in) are all it needs. See engine/README.md.
//
// 豆豆 is Luna (Jason 12-09: 豆豆就是 Luna 的职位，专门是管家). With "ha_url" + "ha_token" set, the home room's tasks do
// not go to Claude: they go to Home Assistant's own Luna (POST /api/conversation/process, agent "ha_agent", default
// conversation.luna), the same assistant Jason talks to at home, with her persona, her local model and her device
// tools. If she cannot answer (the PC with her model is off), HA's built-in agent ("ha_fallback", default
// conversation.home_assistant) still handles plain commands like 关灯. Only the task text goes to HA: no mail.
//   { …, "ha_url": "http://192.168.1.190:8123", "ha_token": "<HA long-lived token>", "ha_agent": "conversation.luna" }

import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir } from 'node:os'
import { join } from 'node:path'

const VERSION = '0.5.0'
const POLL_MS = 20_000
const RUN_TIMEOUT_MS = 3 * 60_000
const WIN = process.platform === 'win32'

function loadConfig() {
  const file = join(homedir(), '.kero', 'engine.json')
  let c = {}
  if (existsSync(file)) {
    try {
      c = JSON.parse(readFileSync(file, 'utf8'))
    } catch (e) {
      die(`读不懂 ${file}：${e.message}`)
    }
  }
  const pick = (k, env) => process.env[env]?.trim() || (typeof c[k] === 'string' ? c[k].trim() : '')
  const url = pick('url', 'KERO_URL').replace(/\/+$/, '')
  const token = pick('token', 'KERO_ENGINE_TOKEN')
  const brain = (pick('brain', 'KERO_BRAIN') || '~/KeroBrain').replace(/^~(?=$|[\\/])/, homedir())
  if (!/^https?:\/\//.test(url)) die(`缺 url：在 ${file} 里写上你的 Kero Office 地址`)
  // the token travels as-is (Bearer), so only over HTTPS; plain http is for a dev server on this machine
  if (!token) die(`缺 token：到 ${url}/engine 做一把钥匙，存进 ${file}（旧的 "secret" 已经不能用了）`)
  if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url)) die(`token 只能走 https：把 ${file} 里的 url 改成 https:// 开头`)
  if (!/^kero_[A-Za-z0-9_-]{43}$/.test(token)) die(`${file} 里的 token 不对：到 ${url}/engine 重新做一把钥匙`)
  return {
    url,
    token,
    brain,
    model: pick('model', 'KERO_MODEL'),
    claude: pick('claude', 'KERO_CLAUDE') || 'claude',
    health: process.env.KERO_HEALTH_FILE?.trim() || '',
    ...haConfig(pick),
  }
}

// Home Assistant (optional): where Luna lives. Plain http is fine here, it is the home network.
function haConfig(pick) {
  const url = pick('ha_url', 'KERO_HA_URL').replace(/\/+$/, '')
  const token = pick('ha_token', 'KERO_HA_TOKEN')
  if (!url && !token) return { ha: null }
  if (!/^https?:\/\//.test(url)) die('ha_url 要写成 http://<HA 地址>:8123')
  if (!token) die('有 ha_url 但缺 ha_token：在 HA 个人资料 → 安全 → 长期访问令牌 做一把')
  return {
    ha: {
      url,
      token,
      agent: pick('ha_agent', 'KERO_HA_AGENT') || 'conversation.luna',
      fallback: pick('ha_fallback', 'KERO_HA_FALLBACK') || 'conversation.home_assistant',
      language: pick('ha_language', 'KERO_HA_LANGUAGE') || 'zh-CN',
    },
  }
}

function die(msg) {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

const cfg = loadConfig()
const log = (...a) => console.log(new Date().toLocaleTimeString('zh-CN', { hour12: false }), ...a)

// ── the office ──

async function office(body) {
  const raw = JSON.stringify(body)
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}` }
  const r = await fetch(`${cfg.url}/api/live/engine`, {
    method: 'POST',
    headers,
    body: raw,
    signal: AbortSignal.timeout(30_000),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`${r.status} ${j.error ?? ''}`.trim())
  return j
}

// ── the brain (private, on this computer only) ──

const ME_TEMPLATE = `# 关于我

写下你希望小橘和大家知道的事：你怎么做决定、喜欢怎样的回答、哪些事不用问你、哪些事一定要问你。
每只动物办事前都会读这份。随时改。

- 回答要短，先说结论。
- 对外的事（发邮件、付钱、合并公开仓库）一定先问我。
`

function brainSetup() {
  mkdirSync(join(cfg.brain, 'journal'), { recursive: true })
  const me = join(cfg.brain, 'me.md')
  if (!existsSync(me)) writeFileSync(me, ME_TEMPLATE)
}

function aboutMe() {
  try {
    return readFileSync(join(cfg.brain, 'me.md'), 'utf8').trim().slice(0, 4000)
  } catch {
    return ''
  }
}

function journal(lines) {
  const d = new Date()
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const file = join(cfg.brain, 'journal', `${day}.md`)
  if (!existsSync(file)) writeFileSync(file, `# ${day}\n`)
  appendFileSync(file, `\n${lines.join('\n')}\n`)
}

// ── health (for Docker) ──

// null: Claude has not run yet since the engine started; true / false: how its last run went
let claudeOk = null

function health(officeOk) {
  if (!cfg.health) return
  try {
    writeFileSync(cfg.health, JSON.stringify({ at: Date.now(), office: officeOk, claude: claudeOk, version: VERSION }))
  } catch {}
}

// ── Claude ──

// The role and the data go in on stdin (no shell quoting of Chinese text); the flags are plain ASCII.
const SYSTEM = 'You are one of the animal assistants in Kero Office. Follow the <role> in the message exactly, use only the data given, and reply in exactly the format it asks for.'

function runClaude(prompt) {
  const args = ['-p', '--output-format', 'json', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--system-prompt', SYSTEM]
  if (cfg.model) args.push('--model', cfg.model)
  // an empty folder: no project, no CLAUDE.md, nothing on this computer to wander into
  const cwd = mkdtempSync(join(tmpdir(), 'kero-engine-'))
  return new Promise((resolve, reject) => {
    // Windows installs claude as a .cmd shim, which only runs through the shell; quote every argument for it
    const child = WIN
      ? spawn([cfg.claude, ...args.map((a) => `"${a}"`)].join(' '), { cwd, shell: true, windowsHide: true })
      : spawn(cfg.claude, args, { cwd })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill(), RUN_TIMEOUT_MS)
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => {
      clearTimeout(timer)
      claudeOk = false
      reject(new Error(`启动不了 Claude Code（${cfg.claude}）：${e.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        let why = (err || out).slice(0, 300)
        try {
          why = String(JSON.parse(out).result ?? why).slice(0, 300)
        } catch {}
        claudeOk = false
        return reject(new Error(`Claude Code 退出码 ${code}：${why}`))
      }
      try {
        const j = JSON.parse(out)
        if (j.is_error) {
          claudeOk = false
          return reject(new Error(String(j.result ?? 'error').slice(0, 300)))
        }
        claudeOk = true
        resolve(String(j.result ?? ''))
      } catch {
        claudeOk = true
        resolve(out)
      }
    })
    child.stdin.end(prompt)
  })
}

// ── Luna (Home Assistant) ──

const LUNA_MODEL = 'Luna · 家里'
// one conversation per day, so 「再调暗一点」 follows 「开桌灯」; HA forgets it on its own after a while
let lunaConv = { day: '', id: '' }

async function haConverse(agent, text, conversationId) {
  const r = await fetch(`${cfg.ha.url}/api/conversation/process`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.ha.token}` },
    body: JSON.stringify({ text, agent_id: agent, language: cfg.ha.language, ...(conversationId ? { conversation_id: conversationId } : {}) }),
    signal: AbortSignal.timeout(90_000),
  })
  if (r.status === 401) throw new Error('HA 不认 ha_token（过期或被删了）')
  if (!r.ok) throw new Error(`HA ${r.status}`)
  const j = await r.json()
  const res = j?.response ?? {}
  const speech = String(res.speech?.plain?.speech ?? '').trim()
  return { ok: res.response_type !== 'error' && !!speech, type: res.response_type, code: res.data?.code, speech, conversationId: j?.conversation_id ?? '' }
}

/** A 豆豆 task, answered by Luna in HA. Same shape as parseAnswer's. */
async function askLuna(text) {
  const day = new Date().toDateString()
  if (lunaConv.day !== day) lunaConv = { day, id: '' }
  let out
  try {
    out = await haConverse(cfg.ha.agent, text, lunaConv.id)
  } catch (e) {
    log(`✗ Luna：${e.message}`)
    out = { ok: false, speech: '', error: e.message }
  }
  if (out.ok) {
    lunaConv.id = out.conversationId || lunaConv.id
    return { status: 'done', reply: out.speech, model: LUNA_MODEL }
  }
  // her model is off (or HA is): HA's own agent still does plain commands
  if (cfg.ha.fallback && !out.error?.startsWith('HA 不认')) {
    try {
      const fb = await haConverse(cfg.ha.fallback, text, '')
      if (fb.ok) return { status: 'done', reply: `${fb.speech}\n（大脑没开，用的是 HA 自带的指令）`, model: LUNA_MODEL }
      if (fb.code !== 'no_intent_match' && fb.speech) return { status: 'waiting', reply: fb.speech, model: LUNA_MODEL }
    } catch {}
  }
  if (out.error) return { status: 'failed', reply: `家里的 Luna 没回应（${out.error}），稍后再试一次。`, model: LUNA_MODEL }
  return { status: 'waiting', reply: out.speech || 'Luna 的大脑现在没开，这件事等电脑开了再办。', model: LUNA_MODEL }
}

function parseAnswer(text) {
  try {
    const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
    if (typeof j.reply === 'string' && j.reply.trim()) return { status: j.can === true ? 'done' : 'waiting', reply: j.reply.trim() }
  } catch {}
  // it ignored the JSON instruction: show what it said, but do not call it done
  return { status: text.trim() ? 'waiting' : 'failed', reply: text.trim() }
}

async function work(t) {
  const [system, user] = [t.messages.find((m) => m.role === 'system')?.content ?? '', t.messages.find((m) => m.role === 'user')?.content ?? '']
  const me = aboutMe()
  const prompt = `<role>\n${system}\n</role>\n\n${me ? `<about_jason note="Jason 自己写的笔记，照着他的习惯办事">\n${me}\n</about_jason>\n\n` : ''}${user}`
  log(`→ ${t.char}：${t.text.slice(0, 60)}`)
  // not an animal's task but writing the office asked for (the morning brief): plain text back, as the role says
  if (t.kind) {
    let text = ''
    try {
      text = (await runClaude(prompt)).trim()
    } catch (e) {
      log(`✗ ${t.char}：${e.message}`)
    }
    await office({ op: 'job', id: t.id, text })
    if (text) journal([`## ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })} · ${t.char} · ${t.text}`, `> ${text.replace(/\n/g, '\n> ')}`])
    log(`${text ? '✓' : '✗'} ${t.char}：${t.text}`)
    return
  }
  let answer
  if (t.team === 'home' && cfg.ha) {
    // 豆豆 is Luna: the task text alone goes to her in HA (not the role or the mail, see the top of this file)
    answer = await askLuna(t.text)
  } else {
    try {
      answer = parseAnswer(await runClaude(prompt))
    } catch (e) {
      log(`✗ ${t.char}：${e.message}`)
      answer = { status: 'failed', reply: '我这边的 Claude 没回应，稍后再试一次。' }
    }
  }
  await office({ op: 'result', id: t.id, status: answer.status, reply: answer.reply, ...(answer.model ? { model: answer.model } : {}) })
  const hm = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  journal([`## ${hm} · ${t.char}`, `**你问**：${t.text}`, `**${t.char}**（${answer.status}）：${answer.reply.replace(/\n/g, '\n> ')}`])
  log(`✓ ${t.char}（${answer.status}）`)
}

// ── loop ──

async function tick() {
  const { tasks = [] } = await office({ op: 'claim', version: VERSION, host: hostname() })
  for (const t of tasks) await work(t)
  return tasks.length
}

// One tiny question, so setup (or a new NAS container) can tell at once whether Claude Code is signed in.
async function check() {
  if (cfg.ha) {
    log(`问家里的 Luna 一句话（${cfg.ha.url}，${cfg.ha.agent}）…`)
    try {
      const r = await haConverse(cfg.ha.agent, '在吗？一句话回答。', '')
      if (r.ok) log(`✓ Luna 能用了：${r.speech.slice(0, 60)}`)
      else log(`! Luna 没答上（${r.code ?? r.type}）：${r.speech.slice(0, 80)}。电脑上的大脑可能没开`)
    } catch (e) {
      die(`连不上家里的 HA：${e.message}`)
    }
  }
  log(`问 Claude 一句话，看它登录了没有（${cfg.claude}）…`)
  try {
    const text = await runClaude('Reply with exactly: OK')
    log(`✓ Claude 能用了：${text.trim().slice(0, 40)}`)
  } catch (e) {
    die(`Claude 用不了：${e.message}\n  在 Docker 里：把 claude setup-token 生成的令牌存进 secrets/claude_oauth_token.txt；在电脑上：先在终端里跑一次 claude 登录。`)
  }
  try {
    await office({ op: 'ping' })
    log(`✓ 办公室也连上了：${cfg.url}`)
  } catch (e) {
    die(`连不上办公室：${e.message}`)
  }
}

async function main() {
  if (process.argv.includes('--check')) return check()
  brainSetup()
  log(`Kero Engine ${VERSION} · ${cfg.url} · 大脑在 ${cfg.brain}${cfg.ha ? ` · 豆豆 = ${cfg.ha.agent}` : ''}`)
  if (process.argv.includes('--once')) {
    const n = await tick()
    log(`办了 ${n} 件，退出`)
    return
  }
  log('开始上班，Ctrl+C 下班')
  let failures = 0
  for (;;) {
    try {
      const n = await tick()
      failures = 0
      health(true)
      if (n) continue // more may be waiting
    } catch (e) {
      failures++
      health(false)
      if (failures === 1 || failures % 30 === 0) log(`连不上办公室：${e.message}`)
    }
    await new Promise((r) => setTimeout(r, POLL_MS))
  }
}

main().catch((e) => die(e.message))
