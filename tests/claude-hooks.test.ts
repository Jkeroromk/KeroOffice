// The Claude Code plugin (claude-plugin/hooks/kero-hooks.mjs): hook events become office events that the engine
// route accepts, and they really make the animal work / wait / finish. Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.ALLOWED_USER_ID = 'user_owner'

const { reset } = await import('./support/fake-db')
const H = await import('../claude-plugin/hooks/kero-hooks.mjs')
const { engineEvent } = await import('@/lib/live/engine')
const { recentActivity, isWorking, waitingOn } = await import('@/lib/live/activity')

const { mkdtempSync, mkdirSync } = await import('node:fs')
const { tmpdir } = await import('node:os')
const { join } = await import('node:path')
// a git checkout named KeroLock, and a plain folder like a user's home
const box = mkdtempSync(join(tmpdir(), 'kero-hooks-'))
const repo = join(box, 'KeroLock')
mkdirSync(join(repo, '.git'), { recursive: true })
const homeDir = join(box, 'zzou2')
mkdirSync(homeDir)

const cfg = { url: 'https://x', token: 'keroev_x', team: 'dev', projects: { kerolock: 'lock' }, agents: { qa: 'ops' }, via: 'pc' }
const at = (o: object) => ({ session_id: 'abcd1234', cwd: repo, ...o })

beforeEach(() => reset())

test('tool calls show a verb and a name only, never paths, prompts or whole commands', () => {
  assert.equal(H.describeTool('Bash', { command: 'cd app && FOO=1 npm test --token=secret' }), '跑 npm')
  assert.equal(H.describeTool('Edit', { file_path: '/home/j/private/lib/data.ts' }), '改 data.ts')
  assert.equal(H.describeTool('mcp__github__create_issue', {}), '用 github')
  const [e] = H.toEvents(at({ hook_event_name: 'UserPromptSubmit', prompt: 'my secret plan' }), cfg, {})
  assert.ok(!JSON.stringify(e).includes('secret'))
})

test('projects pick the room; a burst of tool calls is one event per 30 s', () => {
  const last = {}
  const a = H.toEvents(at({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: {} }), cfg, last, 1_000_000)
  const b = H.toEvents(at({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: {} }), cfg, last, 1_010_000)
  const c = H.toEvents(at({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: {} }), cfg, last, 1_040_000)
  assert.equal(a.length, 1)
  assert.equal(a[0].team, 'lock')
  assert.equal(a[0].project, 'KeroLock')
  assert.equal(b.length, 0)
  assert.equal(c.length, 1)
})

test('a subagent is handed off to its own room and line of work', () => {
  const ev = H.toEvents(at({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'my-plugin:qa' }), cfg, {})
  assert.deepEqual(ev.map((e: any) => [e.team, e.kind, e.to]), [['lock', 'handoff', 'ops'], ['ops', 'start', undefined]])
  assert.equal(ev[1].thread, 'Claude Code #abcd · qa')
  // Claude Code's own internal agents (empty agent_type) are ignored
  assert.equal(H.toEvents(at({ hook_event_name: 'SubagentStop', agent_id: 'a2', agent_type: '' }), cfg, {}).length, 0)
})

test('the engine route takes every event the hooks send, and the animal really works, waits and finishes', async () => {
  const send = async (o: object, now?: number) => {
    for (const e of H.toEvents(at(o), cfg, {}, now) as any[]) assert.ok(await engineEvent('user_owner', e.team, e.kind, e.text, e.to, { project: e.project, thread: e.thread }))
  }
  await send({ hook_event_name: 'UserPromptSubmit' })
  await send({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'qa' })
  let rows = await recentActivity('user_owner')
  assert.ok(isWorking('lock', rows))
  assert.ok(isWorking('ops', rows))
  await send({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1\nboom' })
  await send({ hook_event_name: 'Notification', notification_type: 'permission_prompt' })
  rows = await recentActivity('user_owner')
  assert.equal(waitingOn('lock', rows)?.text, '等你批准')
  await send({ hook_event_name: 'Stop' })
  rows = await recentActivity('user_owner')
  assert.equal(waitingOn('lock', rows), null)
})

test('a claude.ai thread is named by its project and title, and 项目归谁 picks the animal', async () => {
  const { projectMap, setProjectTeam, teamFor } = await import('@/lib/live/projects')
  const none = { url: 'https://x', token: 'keroev_x', team: 'dev', projects: {}, agents: {} }
  const last = {}
  const prompt = 'Project: "Jkeroro Studio" (id: chan_1)\nThread title: "找本周的线索"\nsecret words here'
  const [e] = H.toEvents({ hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: '/home/user', prompt }, none, last) as any[]
  assert.equal(e.project, 'Jkeroro Studio')
  assert.equal(e.thread, '找本周的线索')
  assert.equal(e.auto, true)
  assert.ok(!JSON.stringify(e).includes('secret'))
  // later events in the session keep the labels
  const [d] = H.toEvents({ hook_event_name: 'Stop', session_id: 's1', cwd: '/home/user' }, none, last) as any[]
  assert.equal(d.thread, '找本周的线索')
  // defaults: Jkeroro Studio → 波波 (接单); anything unknown stays with the sender's room
  assert.equal(teamFor(await projectMap('user_owner'), 'jkeroro-studio'), 'biz')
  assert.equal(teamFor(await projectMap('user_owner'), 'Something else'), undefined)
  // the user moves a project; another user's map is untouched
  await setProjectTeam('user_owner', 'jkeroro studio', 'art')
  assert.equal(teamFor(await projectMap('user_owner'), 'Jkeroro Studio'), 'art')
  assert.equal(teamFor(await projectMap('user_alice'), 'Jkeroro Studio'), 'biz')
})

test('the engine route puts an auto event in the room 项目归谁 names, for that key\'s user only', async () => {
  const { createEngineKey } = await import('@/lib/live/engine-key')
  const { setProjectTeam } = await import('@/lib/live/projects')
  const { POST } = await import('@/app/api/live/engine/route')
  const k = await createEngineKey('user_alice', 'cloud', 'events')
  assert.ok('token' in k)
  await setProjectTeam('user_alice', '美术工坊', 'money')
  const send = (body: object) =>
    POST(new Request('https://office.test/api/live/engine', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${(k as any).token}` }, body: JSON.stringify(body) }) as any)
  assert.equal((await send({ op: 'event', team: 'dev', kind: 'start', text: '开工', project: '美术工坊', thread: 't', auto: true })).status, 200)
  assert.equal((await send({ op: 'event', team: 'dev', kind: 'start', text: '开工', project: '美术工坊', thread: 't2' })).status, 200)
  const rows = await recentActivity('user_alice')
  assert.deepEqual(rows.map((r) => r.team).sort(), ['dev', 'money'])
  assert.equal((await recentActivity('user_owner')).length, 0)
})

test('a finished thread reports to 豆豆, a closed one stops working, and Luna can ask how things stand', async () => {
  const { createEngineKey } = await import('@/lib/live/engine-key')
  const { POST } = await import('@/app/api/live/engine/route')
  const { GET } = await import('@/app/api/home/progress/route')
  const ev = await createEngineKey('user_owner', 'cloud', 'events')
  const home = await createEngineKey('user_owner', 'luna', 'home')
  const send = (body: object) =>
    POST(new Request('https://office.test/api/live/engine', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${(ev as any).token}` }, body: JSON.stringify(body) }) as any)
  const none = { url: 'https://x', token: 'k', team: 'dev', projects: {}, agents: {} }
  const last = {}
  const prompt = 'Project: "美术工坊"\nThread title: "做新的狐狸模型"'
  for (const e of H.toEvents({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/home/user', prompt }, none, last) as any[]) await send(e)
  let rows = await recentActivity('user_owner')
  assert.ok(isWorking('art', rows))
  for (const e of H.toEvents({ hook_event_name: 'SessionEnd', session_id: 's', cwd: '/home/user' }, none, last) as any[]) await send(e)
  rows = await recentActivity('user_owner')
  assert.ok(rows.some((r) => r.kind === 'handoff' && r.to === 'home' && r.text.includes('做狐狸') === false && r.text.includes('做新的狐狸模型')))
  const ask = (key: string) => GET(new Request(`https://office.test/api/home/progress?key=${key}`))
  assert.equal((await ask((ev as any).token)).status, 401) // an events key cannot read
  const j = await (await ask((home as any).token)).json()
  assert.equal(j.threads[0].thread, '做新的狐狸模型')
  assert.equal(j.threads[0].state, 'done')
  assert.match(j.speech, /今天做完了 1 个/)
})

test('a computer session outside a repository is no project, and its folders never join the claude.ai list', async () => {
  const { hookActivity, removeProject, hiddenProjects, projectMap } = await import('@/lib/live/projects')
  assert.equal(H.repoOf(homeDir), '')
  assert.equal(H.loadConfig({ CLAUDE_CODE_REMOTE: 'true' } as any, homeDir).via, 'cloud')
  assert.equal(H.loadConfig({} as any, homeDir).via, 'pc')
  const pc = H.toEvents({ session_id: 's1', cwd: homeDir, hook_event_name: 'UserPromptSubmit', prompt: 'hi' }, cfg, {}) as any[]
  assert.equal(pc[0].project, 'Claude Code')
  assert.equal(pc[0].via, 'pc')
  const cloudCfg = { ...cfg, projects: {}, via: 'cloud' }
  const cloud = H.toEvents({ session_id: 's2', cwd: box, hook_event_name: 'UserPromptSubmit', prompt: 'Project: "美术工坊"\nThread title: "做小猫"' }, cloudCfg, {}) as any[]
  for (const e of [...pc, ...cloud]) await engineEvent('user_owner', e.team, e.kind, e.text, e.to, { project: e.project, thread: e.thread, via: e.via })
  // an older event with a folder name and no via (before this change) is left out too
  await engineEvent('user_owner', 'dev', 'start', '开工', undefined, { project: 'zzou2' })
  const act = await hookActivity('user_owner')
  assert.deepEqual(act.seen, ['美术工坊'])
  assert.ok(act.heard.cloud && act.heard.pc)
  // taking a default project off the list hides it; putting it back is a pick in the list
  await removeProject('user_owner', '美术工坊')
  assert.equal((await projectMap('user_owner'))['美术工坊'], undefined)
  assert.deepEqual(await hiddenProjects('user_owner'), ['美术工坊'])
})
