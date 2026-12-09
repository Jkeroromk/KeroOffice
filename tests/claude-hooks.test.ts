// The Claude Code plugin (claude-plugin/hooks/kero-hooks.mjs): hook events become office events that the engine
// route accepts, and they really make the animal work / wait / finish. Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.ALLOWED_USER_ID = 'user_owner'

const { reset } = await import('./support/fake-db')
const H = await import('../claude-plugin/hooks/kero-hooks.mjs')
const { engineEvent } = await import('@/lib/live/engine')
const { recentActivity, isWorking, waitingOn } = await import('@/lib/live/activity')

const cfg = { url: 'https://x', token: 'keroev_x', team: 'dev', projects: { kerolock: 'lock' }, agents: { qa: 'ops' } }
const at = (o: object) => ({ session_id: 'abcd1234', cwd: '/e/Kero/KeroLock', ...o })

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
