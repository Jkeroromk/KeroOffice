#!/usr/bin/env node
// Kero Office hooks for Claude Code: the animals move with your real work.
//
// Claude Code runs this (async, so it never slows Claude down) on a few hook events and passes the event as JSON on
// stdin. It turns that into one Kero Office event and posts it to <office>/api/live/engine with an events key
// (keroev_…, made on <office>/engine). No model calls, no dependencies; Node 18+.
//
//   UserPromptSubmit          start     开工
//   PreToolUse                start     改 data.ts / 跑 npm / 看 README.md …   (at most one every 30 s per agent)
//   PostToolUseFailure        error     跑 npm 失败（Exit code 1）
//   SubagentStart             handoff + start on the subagent's room (its own line of work)
//   SubagentStop              done      on the subagent's room
//   Notification              needs_you 等你批准   (permission prompts and questions only)
//   Stop / StopFailure        done / error   (a finished thread also reports to 豆豆, server side)
//   SessionEnd                done      线程结束
//
// Privacy: never sends your prompt, file contents, paths (only a file's name) or a whole command (only its first word).
//
// Settings, first found wins for each field:
//   env    KERO_URL, KERO_EVENTS_TOKEN (or KERO_ENGINE_TOKEN)
//   file   ~/.kero/hooks.json  { "url", "token", "team": "dev", "projects": { "KeroLock": "lock" }, "agents": { "qa": "ops" } }
//   file   ~/.kero/engine.json { "url", "token" }   (Kero Engine's own settings, if this computer runs it)
// Without a url and a token it does nothing, quietly.

import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'

export const TEAMS = ['mail', 'boss', 'ops', 'dev', 'school', 'home', 'lock', 'money', 'art', 'biz']
export const TOOL_EVERY_MS = 30_000

const readJson = (p) => {
  try {
    // Windows PowerShell 5's Out-File -Encoding utf8 writes a BOM, which JSON.parse refuses
    return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return {}
  }
}

export function loadConfig(env = process.env, home = homedir()) {
  const hooks = readJson(join(home, '.kero', 'hooks.json'))
  const engine = readJson(join(home, '.kero', 'engine.json'))
  const str = (...v) => v.find((x) => typeof x === 'string' && x.trim())?.trim() ?? ''
  return {
    url: str(env.KERO_URL, hooks.url, engine.url).replace(/\/+$/, ''),
    token: str(env.KERO_EVENTS_TOKEN, env.KERO_ENGINE_TOKEN, hooks.token, engine.token),
    team: TEAMS.includes(hooks.team) ? hooks.team : 'dev',
    projects: hooks.projects && typeof hooks.projects === 'object' ? hooks.projects : {},
    agents: hooks.agents && typeof hooks.agents === 'object' ? hooks.agents : {},
    // claude.ai's cloud sessions say so; anything else runs on the user's own computer
    via: env.CLAUDE_CODE_REMOTE === 'true' ? 'cloud' : 'pc',
  }
}

const lookup = (map, key) => {
  if (!key) return undefined
  const k = Object.keys(map).find((x) => x.toLowerCase() === key.toLowerCase())
  const v = k ? map[k] : undefined
  return TEAMS.includes(v) ? v : undefined
}

/** What one tool call looks like in an animal's 动态: a verb and at most a file name or a command's first word. */
export function describeTool(name = '', input = {}) {
  const file = input.file_path || input.notebook_path || input.path
  const short = (p) => (typeof p === 'string' && p ? basename(p).slice(0, 40) : '')
  switch (name) {
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return short(file) ? `改 ${short(file)}` : '改文件'
    case 'Read':
      return short(file) ? `看 ${short(file)}` : '看文件'
    case 'Bash':
    case 'PowerShell': {
      const cmd = typeof input.command === 'string' ? input.command.trim() : ''
      // the first real program: "cd app && FOO=1 npm test" shows "npm"
      const segment = cmd.split(/&&|\|\||;|\|/).map((s) => s.trim().split(/\s+/).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))).find((w) => w.length && w[0] !== 'cd')
      const first = basename(segment?.[0] ?? '').replace(/[^A-Za-z0-9._+-]/g, '').slice(0, 20)
      return first ? `跑 ${first}` : '跑命令'
    }
    case 'Grep':
    case 'Glob':
      return '搜代码'
    case 'WebFetch':
    case 'WebSearch':
      return '查网页'
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return '排计划'
    default: {
      const m = /^mcp__([^_]+(?:_[^_]+)*?)__/.exec(name)
      if (m) return `用 ${m[1].slice(0, 20)}`
      return name ? `用 ${name.slice(0, 20)}` : '干活'
    }
  }
}

/**
 * A claude.ai project thread starts with a context block that names its project and thread
 * (`Project: "美术工坊"`, `Thread title: "…"`). Only those two labels are taken from it; nothing else of the prompt.
 */
export function labelsFrom(prompt) {
  if (typeof prompt !== 'string') return {}
  const pick = (re) => (re.exec(prompt)?.[1] ?? '').replace(/\s+/g, ' ').trim()
  const project = pick(/\bProject: "([^"\n]{1,60})"/).slice(0, 40)
  const thread = pick(/\bThread title: "([^"\n]{1,120})"/).slice(0, 60)
  return { ...(project ? { project } : {}), ...(thread ? { thread } : {}) }
}

/**
 * The repository a session works in: cwd itself, or the one git checkout under it (cloud sessions start a level up).
 * Not a repository (a home folder, Desktop…): no name, so the user folder (its name is the login) never shows up as a project.
 */
export function repoOf(cwd) {
  if (typeof cwd !== 'string' || !cwd) return ''
  try {
    if (existsSync(join(cwd, '.git'))) return basename(cwd)
    const subs = readdirSync(cwd, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(cwd, d.name, '.git')))
    if (subs.length === 1) return subs[0].name
  } catch {}
  return ''
}

/**
 * One hook event in, zero or more office events out (pure, for tests).
 * `last` is when this session last sent a tool event per agent ("" = the main agent); it is updated in place.
 */
export function toEvents(input, cfg, last = {}, now = Date.now()) {
  const ev = input?.hook_event_name
  const sid = typeof input?.session_id === 'string' ? input.session_id : ''
  // labels the session's first prompt gave (claude.ai project + thread title), kept with the throttle state
  if (input?.hook_event_name === 'UserPromptSubmit') {
    const l = labelsFrom(input.prompt)
    if (l.project) last.__project = l.project
    if (l.thread) last.__thread = l.thread
  }
  const project = (last.__project || repoOf(input?.cwd) || 'Claude Code').slice(0, 40)
  const own = lookup(cfg.projects, project)
  const mainTeam = own ?? cfg.team
  const mainThread = last.__thread || `Claude Code #${sid.replace(/[^A-Za-z0-9]/g, '').slice(0, 4) || '?'}`
  const agentType = typeof input?.agent_type === 'string' ? input.agent_type : ''
  const agentId = typeof input?.agent_id === 'string' ? input.agent_id : ''
  // a hook inside a subagent: that subagent's room and line of work
  const inSub = !!(agentId && agentType)
  const subTeam = lookup(cfg.agents, agentType.split(':').pop()) ?? mainTeam
  const team = inSub ? subTeam : mainTeam
  const thread = inSub ? `${mainThread} · ${agentType.split(':').pop().slice(0, 30)}` : mainThread
  const base = { op: 'event', project, ...(cfg.via ? { via: cfg.via } : {}) }
  // no room of our own for the main agent's events: the office's 项目归谁 decides (lib/live/projects.ts)
  const one = (kind, text, t = team, th = thread, extra = {}) => ({ ...base, team: t, kind, text, thread: th, ...(t === mainTeam && !own ? { auto: true } : {}), ...extra })

  switch (ev) {
    case 'UserPromptSubmit':
      return [one('start', '开工')]
    case 'PreToolUse': {
      if (input.tool_name === 'Agent' || input.tool_name === 'Task') return [] // SubagentStart says it better
      const key = inSub ? agentId : ''
      if (now - (last[key] ?? 0) < TOOL_EVERY_MS) return []
      last[key] = now
      return [one('start', describeTool(input.tool_name, input.tool_input ?? {}))]
    }
    case 'PostToolUseFailure': {
      if (input.is_interrupt) return []
      const code = /^Exit code (\d+)/.exec(typeof input.error === 'string' ? input.error : '')
      return [one('error', `${describeTool(input.tool_name, input.tool_input ?? {})} 失败${code ? `（Exit code ${code[1]}）` : ''}`)]
    }
    case 'SubagentStart': {
      if (!agentType) return []
      const name = agentType.split(':').pop().slice(0, 30)
      const th = `${mainThread} · ${name}`
      const out = []
      // on the subagent's line, so the main animal's own line (its last start) keeps it at its desk
      if (subTeam !== mainTeam) out.push(one('handoff', `交给 ${name}`, mainTeam, th, { to: subTeam }))
      out.push(one('start', `${name} 开工`, subTeam, th))
      return out
    }
    case 'SubagentStop': {
      if (!agentType) return [] // Claude Code's own internal agents
      const name = agentType.split(':').pop().slice(0, 30)
      delete last[agentId]
      return [one('done', `${name} 做完了`, subTeam, `${mainThread} · ${name}`)]
    }
    case 'Notification':
      return [one('needs_you', input.notification_type === 'permission_prompt' ? '等你批准' : '等你回答')]
    case 'Stop':
      for (const k of Object.keys(last)) if (!k.startsWith('__')) delete last[k]
      return [one('done', '做完一轮')]
    case 'StopFailure':
      return [one('error', '这一轮出错停了')]
    case 'SessionEnd':
      return [one('done', '线程结束')]
    default:
      return []
  }
}

// ── run as a hook ──

async function readStdin() {
  let s = ''
  for await (const chunk of process.stdin) s += chunk
  return s
}

async function main() {
  const cfg = loadConfig()
  if (!/^https?:\/\//.test(cfg.url) || !cfg.token) return
  let input
  try {
    input = JSON.parse(await readStdin())
  } catch {
    return
  }
  // per-session throttle state, so a burst of tool calls is one line, not fifty
  const dir = process.env.CLAUDE_PLUGIN_DATA || join(tmpdir(), 'kero-hooks')
  const file = join(dir, `${String(input.session_id ?? 'x').replace(/[^A-Za-z0-9-]/g, '').slice(0, 64) || 'x'}.json`)
  const last = readJson(file)
  const events = toEvents(input, cfg, last)
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify(last))
  } catch {}
  for (const body of events) {
    await fetch(`${cfg.url}/api/live/engine`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    }).catch(() => {})
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('kero-hooks.mjs')) {
  main().catch(() => {}).finally(() => process.exit(0))
}
