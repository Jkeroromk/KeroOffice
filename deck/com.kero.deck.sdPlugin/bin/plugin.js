'use strict'
/**
 * KeroDeck — Kero Office on a Stream Deck. No dependencies and no build step: Stream Deck runs this file with its own
 * Node.js (manifest "Nodejs") and talks to it over a local WebSocket (Elgato's SDK 2 protocol, spoken directly here).
 *
 *   小动物 key   GET <office>/api/live/deck every 20 s → the animal's face for its mood (from the office's real events:
 *                干活 / 等你 / 做完 / 卡住 / 空闲 / 睡觉) + its speech bubble as the title, and how long ago when an event set it
 *   Runner key   %LOCALAPPDATA%\KeroBridge\status.json (the same file the desktop orb reads, checked every 2 s);
 *                falls back to the office's copy when the file is not there
 *   天气 key     the office's weather + how many things wait on Jason
 *
 * Settings: %LOCALAPPDATA%\KeroBridge\office.json  {"url": "https://…", "secret": "<KERO_DECK_SECRET>"} — shared with
 * the runner (tools/runner/office.py). Requests are signed like Kero Office's other machine routes (HMAC-SHA256).
 * The plugin only reads, opens pages, and (runner key held 1 s) creates / removes the runner's PAUSE file, the same
 * thing the orb's 暂停 button and Kero Office's 暂停 switch do (tools/runner/office.py keeps all three in step).
 *
 * Animated keys (task 025): frames baked by deck/bake.py (imgs/anim/) are cycled with setImage, at most 10 fps, and
 * only for keys on the current page (Stream Deck sends willDisappear for the others). Calm states stay still; the
 * idle animals only sway now and then. "animate": false in office.json turns it all off.
 */
const cp = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const net = require('net')
const os = require('os')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const STATE_DIR = process.env.KERO_BRIDGE_STATE || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'KeroBridge') : path.join(os.homedir(), '.kerobridge'))
const CONFIG = path.join(STATE_DIR, 'office.json')
const STATUS = path.join(STATE_DIR, 'status.json')
const PAUSE = path.join(STATE_DIR, 'PAUSE')

const OFFICE_EVERY = 20_000
const OFFICE_RETRY = 60_000
const STATUS_EVERY = 2_000
const HOLD_MS = 1_000

const ANIMAL = 'com.kero.deck.animal'
const RUNNER = 'com.kero.deck.runner'
const OFFICE = 'com.kero.deck.office'
// 029: ten animals. The old six keep their place in the order, so a new key still picks them first.
const TEAM_ORDER = ['mail', 'school', 'home', 'lock', 'money', 'dev', 'boss', 'ops', 'art', 'biz']
const TEAM_ANIMAL = {
  mail: 'bee', school: 'owl', home: 'bichon', lock: 'frog', dev: 'beaver', money: 'squirrel',
  boss: 'fox', ops: 'hedgehog', art: 'panda', biz: 'penguin',
}
const TEAM_CHAR = {
  mail: '蜜柚', school: '墨白', home: '豆豆', lock: '青柠', dev: '阿木', money: '栗子',
  boss: '小橘', ops: '球球', art: '团子', biz: '波波',
}

// ───────────────────────────── minimal WebSocket client (RFC 6455, text frames) ─────────────────────────────

function connect(port, onOpen, onMessage) {
  const sock = net.connect(Number(port), '127.0.0.1')
  const key = crypto.randomBytes(16).toString('base64')
  let buf = Buffer.alloc(0)
  let open = false
  let parts = []

  const frame = (op, data) => {
    const len = data.length
    const head = len < 126 ? Buffer.from([0x80 | op, 0x80 | len]) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10)
    if (len >= 126 && len < 65536) {
      head[0] = 0x80 | op
      head[1] = 0x80 | 126
      head.writeUInt16BE(len, 2)
    } else if (len >= 65536) {
      head[0] = 0x80 | op
      head[1] = 0x80 | 127
      head.writeBigUInt64BE(BigInt(len), 2)
    }
    const mask = crypto.randomBytes(4) // a client must mask every frame
    const body = Buffer.from(data)
    for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3]
    sock.write(Buffer.concat([head, mask, body]))
  }

  const parse = () => {
    for (;;) {
      if (buf.length < 2) return
      const b0 = buf[0]
      const b1 = buf[1]
      let len = b1 & 0x7f
      let off = 2
      if (len === 126) {
        if (buf.length < 4) return
        len = buf.readUInt16BE(2)
        off = 4
      } else if (len === 127) {
        if (buf.length < 10) return
        len = Number(buf.readBigUInt64BE(2))
        off = 10
      }
      let mask = null
      if (b1 & 0x80) {
        if (buf.length < off + 4) return
        mask = buf.subarray(off, off + 4)
        off += 4
      }
      if (buf.length < off + len) return
      let data = Buffer.from(buf.subarray(off, off + len))
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3]
      buf = buf.subarray(off + len)
      const op = b0 & 0x0f
      if (op === 8) {
        sock.end()
        return
      }
      if (op === 9) frame(10, data) // ping → pong
      else if (op === 0 || op === 1 || op === 2) {
        parts.push(data)
        if (b0 & 0x80) {
          const text = Buffer.concat(parts).toString('utf8')
          parts = []
          try {
            onMessage(JSON.parse(text))
          } catch (e) {
            log('bad message: ' + e.message)
          }
        }
      }
    }
  }

  sock.on('connect', () => {
    sock.write(
      `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
    )
  })
  sock.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    if (!open) {
      const end = buf.indexOf('\r\n\r\n')
      if (end < 0) return
      const head = buf.subarray(0, end).toString()
      if (!/^HTTP\/1\.1 101/.test(head)) {
        console.error('[KeroDeck] WebSocket upgrade refused:', head.split('\r\n')[0])
        process.exit(1)
      }
      buf = buf.subarray(end + 4)
      open = true
      onOpen()
    }
    parse()
  })
  // Stream Deck closes the socket when it quits or reloads the plugin: then this process is done.
  sock.on('close', () => process.exit(0))
  sock.on('error', (e) => {
    console.error('[KeroDeck] socket error', e.message)
    process.exit(1)
  })
  return { send: (obj) => open && frame(1, Buffer.from(JSON.stringify(obj), 'utf8')) }
}

// ───────────────────────────── Stream Deck plumbing ─────────────────────────────

const argv = (name) => {
  const i = process.argv.indexOf('-' + name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

let ws = { send() {} }
const log = (message) => ws.send({ event: 'logMessage', payload: { message: '[KeroDeck] ' + message } })

/** context → { action, settings, device, sent: { image, title } } */
const keys = new Map()

const imgCache = new Map()
function img(rel) {
  if (!imgCache.has(rel)) {
    try {
      imgCache.set(rel, 'data:image/png;base64,' + fs.readFileSync(path.join(ROOT, 'imgs', rel + '.png')).toString('base64'))
    } catch {
      imgCache.set(rel, null)
    }
  }
  return imgCache.get(rel)
}

// ───────────────────────────── animation ─────────────────────────────
// A key's animation is a list of frames; frame 0 is the rest pose. With `hold`, the key rests that long on frame 0
// between two plays (sway / hop / shake / sweep); without it, it loops (spin / breathe / rain).
const MAX_FPS = 10
const seq = (rest, prefix, order) => [rest, ...order.map((i) => prefix + i)]
const ANIM = {
  spin: (b) => ({ frames: [0, 1, 2, 3, 4, 5].map((f) => `anim/runner-spin-${b}-${f}`), fps: 8 }),
  breathe: () => ({ frames: [0, 1, 2, 3, 4, 5, 6, 7].map((f) => `anim/runner-breathe-${f}`), fps: 4 }),
  shake: () => ({ frames: seq('runner/blocked', 'anim/runner-shake-', [0, 1, 2, 3, 4]), fps: 10, hold: 2500 }),
  sway: (a) => ({ frames: seq(`keys/${a}-idle`, `anim/${a}-sway-`, [0, 1, 0, 'R', 2, 3, 2]).map((f) => (f.endsWith('R') ? `keys/${a}-idle` : f)), fps: 4, hold: 9000 }),
  hop: (a) => ({ frames: seq(`keys/${a}-waiting`, `anim/${a}-hop-`, [0, 1, 0]), fps: 10, hold: 2200 }),
  rain: (w) => ({ frames: [0, 1, 2, 3].map((f) => `anim/office-${w}-${f}`), fps: 5 }),
  sweep: () => ({ frames: seq('office/sunny', 'anim/office-sunny-', [0, 1, 2, 3, 4, 5, 6, 7]), fps: 10, hold: 7000 }),
}

/** context → { name, frames, fps, hold, i, next } */
const anims = new Map()
let animTimer = null

function animOn() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG, 'utf8').replace(/^\uFEFF/, '')).animate !== false
  } catch {
    return true
  }
}

/** Show a key: animated when `anim` = [name, spec] is given (and animation is on), otherwise the still picture. */
function show(context, still, title, anim) {
  if (!anim || !animOn() || !keys.has(context)) {
    anims.delete(context)
    return paint(context, still, title)
  }
  const [name, spec] = anim
  let a = anims.get(context)
  if (!a || a.name !== name) {
    const frames = spec.frames.map(img).filter(Boolean)
    if (frames.length < 2) {
      anims.delete(context)
      return paint(context, still, title)
    }
    // start somewhere random so a row of animals does not move in lockstep
    a = { name, frames, fps: Math.min(spec.fps, MAX_FPS), hold: spec.hold || 0, i: 0, next: Date.now() + (spec.hold ? Math.random() * spec.hold : 1000 / spec.fps) }
    anims.set(context, a)
    scheduleAnim()
  }
  paint(context, a.frames[a.i], title)
}

function scheduleAnim() {
  clearTimeout(animTimer)
  animTimer = null
  if (!anims.size) return
  let soonest = Infinity
  for (const a of anims.values()) soonest = Math.min(soonest, a.next)
  animTimer = setTimeout(stepAnim, Math.max(1000 / MAX_FPS, soonest - Date.now()))
}

function stepAnim() {
  const now = Date.now()
  for (const [context, a] of anims) {
    if (!keys.has(context)) {
      anims.delete(context)
      continue
    }
    if (now + 5 < a.next) continue
    a.i = (a.i + 1) % a.frames.length
    a.next = now + (a.i === 0 && a.hold ? a.hold : 1000 / a.fps)
    paint(context, a.frames[a.i], keys.get(context).sent.title)
  }
  scheduleAnim()
}

function paint(context, image, title) {
  const k = keys.get(context)
  if (!k) return
  if (image && k.sent.image !== image) {
    k.sent.image = image
    ws.send({ event: 'setImage', context, payload: { image, target: 0 } })
  }
  if (k.sent.title !== title) {
    k.sent.title = title
    ws.send({ event: 'setTitle', context, payload: { title, target: 0 } })
  }
}

/** Key titles do not wrap: break into short lines by display width (a CJK character ≈ 2 Latin ones), keeping
 *  Latin words / numbers whole when they fit on a line. */
function wrap(text, perLine = 5, lines = 2) {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  const width = (t) => [...t].reduce((n, ch) => n + (/[\u2e80-\uffff]/.test(ch) ? 1 : 0.55), 0)
  const tokens = []
  for (const tok of s.match(/[\u2e80-\uffff]|[^\s\u2e80-\uffff]+|\s+/gu) || []) {
    if (width(tok) > 2.5) tokens.push(...tok) // only short words / numbers stay whole; long ones split anywhere
    else tokens.push(tok)
  }
  const out = []
  let line = ''
  for (const tok of tokens) {
    if (width(line + tok) > perLine + 0.01 && line.trim()) {
      out.push(line.trim())
      if (out.length === lines) {
        out[lines - 1] = [...out[lines - 1]].slice(0, -1).join('') + '…'
        return out.join('\n')
      }
      line = tok.trim() ? tok : ''
    } else line += tok
  }
  if (line.trim()) out.push(line.trim())
  return out.join('\n')
}

// ───────────────────────────── data: office + local runner status ─────────────────────────────

function config() {
  try {
    const c = JSON.parse(fs.readFileSync(CONFIG, 'utf8').replace(/^﻿/, ''))
    const url = String(c.url || '').replace(/\/+$/, '')
    const secret = String(c.secret || '').trim()
    // optional: where the Runner key goes when there is no task link (e.g. your Kero-Bridge BOARD.md)
    const board = /^https:\/\//.test(String(c.board || '')) ? String(c.board) : null
    return url.startsWith('https://') && secret.length >= 32 ? { url, secret, board } : null
  } catch {
    return null
  }
}

/** office: { ok: true, data } | { ok: false, why: '没设置' | '连不上' } | null (not asked yet) */
let office = null
let officeTimer = null
let polling = false

async function pollOffice() {
  clearTimeout(officeTimer)
  if (polling) return
  polling = true
  const c = config()
  let next = OFFICE_EVERY
  if (!c) {
    office = { ok: false, why: '没设置' }
    next = OFFICE_RETRY
  } else {
    const ts = String(Math.floor(Date.now() / 1000))
    const sig = crypto.createHmac('sha256', c.secret).update(ts + '.').digest('hex')
    try {
      const r = await fetch(c.url + '/api/live/deck', {
        headers: { 'x-hive-source': 'kero-deck', 'x-hive-timestamp': ts, 'x-hive-signature': sig },
        signal: AbortSignal.timeout(10_000),
      })
      if (!r.ok) throw new Error('HTTP ' + r.status)
      office = { ok: true, data: await r.json() }
    } catch (e) {
      if (!office || office.ok !== false || office.err !== e.message) log('office: ' + e.message)
      office = { ok: false, why: '连不上', err: e.message }
      next = OFFICE_RETRY
    }
  }
  polling = false
  render()
  // Only keep asking while a KeroDeck key is on screen.
  if (keys.size) officeTimer = setTimeout(pollOffice, next)
}

let local = null // the runner's status.json, when this PC has the runner
let localMtime = 0
function readLocal() {
  try {
    const m = fs.statSync(STATUS).mtimeMs
    if (m === localMtime && local) return false
    localMtime = m
    local = JSON.parse(fs.readFileSync(STATUS, 'utf8').replace(/^﻿/, ''))
    return true
  } catch {
    const had = !!local
    local = null
    localMtime = 0
    return had
  }
}

// ───────────────────────────── what each key shows ─────────────────────────────

function animalKey(context, k) {
  const team = k.settings.team
  const animal = TEAM_ANIMAL[team] || 'bee'
  if (!office) return show(context, img(`keys/${animal}-idle`), TEAM_CHAR[team] || '')
  if (!office.ok) return show(context, img(`keys/${animal}-sleeping`), office.why)
  const t = (office.data.teams || []).find((x) => x.id === team)
  if (!t) return show(context, img(`keys/${animal}-sleeping`), '找不到')
  const mood = MOODS.includes(t.mood) ? t.mood : 'idle'
  const line = t.pending > 0 && mood === 'waiting' && !/\d/.test(t.line) ? `${t.pending} 件等你 · ${t.line}` : t.line
  // 1.4: when a real event set the mood (卡住, 做完, started), the second line says how long ago, like the office's 动态
  const when = t.since ? ago(t.since) : ''
  const title = when ? wrap(line.replace(/^(卡住|出错|做完|正在)：/, ''), 5, 1) + '\n' + when : wrap(line) // the face already says which
  // idle: a gentle sway now and then; waiting for Jason: a little hop; everything else stays still (calm keys)
  const anim = mood === 'idle' ? ['sway', ANIM.sway(animal)] : mood === 'waiting' ? ['hop', ANIM.hop(animal)] : null
  show(context, img(`keys/${animal}-${mood}`), title, anim)
}

const MOODS = ['working', 'waiting', 'done', 'idle', 'sleeping', 'error']

/** "刚刚" / "12分前" / "3小时前" / "2天前": short enough for a key's second line. */
function ago(iso, now = Date.now()) {
  const m = Math.round((now - Date.parse(iso)) / 60_000)
  if (!Number.isFinite(m)) return ''
  return m < 1 ? '刚刚' : m < 60 ? `${m}分前` : m < 1440 ? `${Math.round(m / 60)}小时前` : `${Math.round(m / 1440)}天前`
}

/** The runner as the orb sees it: the local status.json first, the office's copy otherwise. */
function runnerNow() {
  if (local) {
    // status.json writes the step as {n, m} (older versions: [n, m])
    const st = local.step
    const step = Array.isArray(st) && st.length === 2 ? st : st && st.m > 0 ? [st.n, st.m] : null
    const age = Date.now() - Date.parse(local.updated || 0)
    let state = local.state
    let stale = false
    if (state !== 'running' && age > 45 * 60_000) state = 'offline' // the 15-min tick stopped: runner task off
    // "running" that went quiet: heartbeats come at least every ~10 min in a live run; without the runner's lock
    // it was an interactive session (2026-12-04, task 024 shown running for hours)
    if (state === 'running' && age > (local.runner_alive === false ? 10 : 35) * 60_000) { state = 'offline'; stale = true }
    return {
      state,
      paused: !!local.paused,
      id: local.task && local.task.id,
      step,
      stage: local.stage || '',
      todo: Array.isArray(local.todo_for_jason) ? local.todo_for_jason.join('；') : local.todo_for_jason || '',
      link: (local.links || {}).issue || (local.links || {}).report || null,
      report: (local.links || {}).report || null,
      stale,
    }
  }
  const r = office && office.ok && office.data.runner
  if (!r) return null
  const m = /^(\d+)\/(\d+)$/.exec(r.step || '')
  return { state: r.state, paused: r.paused, id: r.task && r.task.id, step: m ? [+m[1], +m[2]] : null, stage: r.line, todo: r.line, link: r.link, report: r.link, remote: true, stale: !!r.stale }
}

function runnerKey(context) {
  const r = runnerNow()
  if (!r) return show(context, img('runner/offline'), office && !office.ok ? office.why : '没有 runner')
  const id = r.id ? r.id + ' ' : ''
  if (r.paused && r.state !== 'running') return show(context, img('runner/paused'), '已暂停\n按住继续')
  switch (r.state) {
    case 'running': {
      const b = r.step ? Math.max(0, Math.min(8, Math.round((r.step[0] / r.step[1]) * 8))) : null
      const pic = b !== null ? img(`runner/running-${b}`) : img('runner/running')
      // a stale "running" (no heartbeat) is shown as offline above; a live one spins
      const title = wrap(`${id}${r.step ? r.step[0] + '/' + r.step[1] : ''}`, 6, 1) + '\n' + wrap(r.stage || '在做任务', 5, 1)
      return show(context, pic, title, [`spin-${b ?? 'x'}`, ANIM.spin(b ?? 'x')])
    }
    case 'needs_you':
      return show(context, img('runner/needs_you'), `${id}等你\n回复 ›`, ['breathe', ANIM.breathe()])
    case 'blocked':
      return show(context, img('runner/blocked'), `${id}卡住了`, ['shake', ANIM.shake()])
    case 'done_recently':
      return show(context, img('runner/done_recently'), `${id}做完 ✓`)
    case 'offline':
      if (r.stale) return show(context, img('runner/offline'), `${id}\n可能停了`)
      return show(context, img('runner/offline'), r.remote ? '电脑没在线' : 'runner\n没在跑')
    default:
      return show(context, img('runner/idle'), '空闲')
  }
}

function officeKey(context) {
  if (!office) return show(context, img('office/sunny'), 'Kero Office')
  if (!office.ok) return show(context, img('office/cloudy'), office.why)
  const d = office.data
  const waiting = (d.teams || []).reduce((n, t) => n + (t.pending || 0), 0)
  // rain drops falling when it rains, a light sweep now and then when it is sunny
  const anim = d.weather === 'rain' || d.weather === 'storm' ? [d.weather, ANIM.rain(d.weather)] : d.weather === 'sunny' ? ['sweep', ANIM.sweep()] : null
  show(context, img(`office/${d.weather}`) || img('office/sunny'), waiting ? `${waiting} 件等你` : '都好～', anim)
}

function render() {
  for (const [context, k] of keys) {
    if (k.action === ANIMAL) animalKey(context, k)
    else if (k.action === RUNNER) runnerKey(context)
    else if (k.action === OFFICE) officeKey(context)
  }
}

// ───────────────────────────── key presses ─────────────────────────────

function open(url) {
  if (url) ws.send({ event: 'openUrl', payload: { url } })
}

/** Is the Kero Office desktop app (0.4+) installed, i.e. does Windows know kerooffice:// links? */
function hasDesktop() {
  if (process.platform !== 'win32') return false
  try {
    cp.execFileSync('reg', ['query', 'HKCU\\Software\\Classes\\kerooffice'], { stdio: 'ignore', windowsHide: true, timeout: 3000 })
    return true
  } catch {
    return false
  }
}

/** Opens a Kero Office page: in the desktop app when it is installed, otherwise on the website. */
function openOffice(c, path) {
  if (hasDesktop()) {
    const link = 'kerooffice:/' + path // "/live?team=mail" → kerooffice://live?team=mail
    try {
      cp.spawn('rundll32.exe', ['url.dll,FileProtocolHandler', link], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
      return
    } catch (e) {
      log('desktop link: ' + e.message)
    }
  }
  if (c) open(c.url + path)
}

const holds = new Map()

function onKeyDown(context, k) {
  if (k.action !== RUNNER) return
  // Held for a second: pause / resume the runner (the orb's 暂停 runner / 继续接任务).
  holds.set(
    context,
    setTimeout(() => {
      holds.set(context, 'done')
      try {
        if (fs.existsSync(PAUSE)) fs.unlinkSync(PAUSE)
        else {
          fs.mkdirSync(STATE_DIR, { recursive: true })
          fs.writeFileSync(PAUSE, 'paused from KeroDeck ' + new Date().toISOString() + '\n')
        }
        ws.send({ event: 'showOk', context })
      } catch (e) {
        log('pause: ' + e.message)
        ws.send({ event: 'showAlert', context })
      }
    }, HOLD_MS),
  )
}

function onKeyUp(context, k) {
  const c = config()
  if (k.action === RUNNER) {
    const h = holds.get(context)
    holds.delete(context)
    if (h === 'done') return
    clearTimeout(h)
    const r = runnerNow()
    if (r && (r.state === 'needs_you' || r.state === 'blocked' || r.state === 'running') && r.link) return open(r.link)
    if (r && r.report) return open(r.report)
    if (c && c.board) return open(c.board)
    if (c || hasDesktop()) return openOffice(c, '/live?team=dev')
    return ws.send({ event: 'showAlert', context })
  }
  if (!c && !hasDesktop()) return ws.send({ event: 'showAlert', context })
  const team = TEAM_ANIMAL[k.settings.team] ? k.settings.team : 'mail'
  if (k.action === ANIMAL) openOffice(c, '/live?team=' + team)
  else if (k.action === OFFICE) openOffice(c, '/live')
}

// ───────────────────────────── events from Stream Deck ─────────────────────────────

function onMessage(m) {
  const { event, context, action } = m
  switch (event) {
    case 'willAppear': {
      const settings = (m.payload && m.payload.settings) || {}
      const k = { action, device: m.device, settings, sent: {} }
      keys.set(context, k)
      if (action === RUNNER) readLocal()
      // A new 小动物 key takes the next animal that is not on this device yet; change it in the key's settings.
      if (action === ANIMAL && !TEAM_ANIMAL[settings.team]) {
        const used = new Set([...keys.values()].filter((x) => x.action === ANIMAL && x.device === m.device && x !== k).map((x) => x.settings.team))
        settings.team = TEAM_ORDER.find((t) => !used.has(t)) || 'mail'
        ws.send({ event: 'setSettings', context, payload: settings })
      }
      if (!office || keys.size === 1) pollOffice()
      else render()
      break
    }
    case 'willDisappear':
      keys.delete(context)
      anims.delete(context)
      break
    case 'didReceiveSettings': {
      const k = keys.get(context)
      if (k) {
        k.settings = (m.payload && m.payload.settings) || {}
        render()
      }
      break
    }
    case 'keyDown': {
      const k = keys.get(context)
      if (k) onKeyDown(context, k)
      break
    }
    case 'keyUp': {
      const k = keys.get(context)
      if (k) onKeyUp(context, k)
      break
    }
    case 'systemDidWakeUp':
      pollOffice()
      break
  }
}

// ───────────────────────────── start ─────────────────────────────

if (require.main === module) {
  const port = argv('port')
  const uuid = argv('pluginUUID')
  const register = argv('registerEvent')
  if (!port || !uuid || !register) {
    console.error('KeroDeck is started by the Stream Deck app (needs -port -pluginUUID -registerEvent -info).')
    process.exit(2)
  }
  ws = connect(
    port,
    () => {
      ws.send({ event: register, uuid })
      log('started, state dir ' + STATE_DIR)
    },
    onMessage,
  )
  setInterval(() => {
    if (keys.size && readLocal()) render()
  }, STATUS_EVERY)
}

module.exports = { wrap, ago, connect, ANIM, _test: { keys, anims, show, img, setWs: (w) => (ws = w) } }
