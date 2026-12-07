// Per-user isolation of Kero Office (lib/live/scope.ts): one signed-in user, or one user's engine, can never see,
// change, delete or claim another user's tasks, activity, engine jobs or engine status. Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.ALLOWED_USER_ID = 'user_owner'

const { rows, reset } = await import('./support/fake-db')
const { signedIn } = await import('./support/fake-clerk')
const { mine } = await import('@/lib/live/scope')
const { requireUser, requireOwner } = await import('@/lib/mail/owner')
const { createTask, listTasks, getTask, setTask, deleteTask } = await import('@/lib/live/tasks')
const { logActivity, recentActivity } = await import('@/lib/live/activity')
const { queueForEngine, queueJob, claim, finish, finishJob, engineOnline, engineEvent } = await import('@/lib/live/engine')

const A = 'user_alice'
const B = 'user_bob'
const OWNER = 'user_owner'

beforeEach(() => reset())

test('scope: a user only matches their own rows; the owner also keeps the rows from before userId existed', () => {
  assert.deepEqual(mine(A), { userId: A })
  assert.deepEqual(mine(OWNER), { OR: [{ userId: OWNER }, { userId: null }] })
  assert.throws(() => mine(''))
})

test('requireUser lets any signed-in user in, requireOwner only the owner', async () => {
  signedIn.userId = null
  assert.equal(await requireUser(), null)
  signedIn.userId = A
  assert.equal(await requireUser(), A)
  assert.equal(await requireOwner(), null)
  signedIn.userId = OWNER
  assert.equal(await requireOwner(), OWNER)
})

test('tasks: B cannot list, read, change, re-queue or delete A’s task', async () => {
  const t = await createTask(A, 'mail', 'A 的私事')
  assert.equal(rows[0].userId, A)

  assert.deepEqual((await listTasks(B)).map((x) => x.id), [])
  assert.deepEqual((await listTasks(A)).map((x) => x.id), [t.id])
  assert.equal(await getTask(B, t.id), null)
  assert.equal(await setTask(B, t.id, 'done', 'hijacked'), null)
  assert.equal(await queueForEngine(B, t), null)
  assert.equal(await deleteTask(B, t.id), false)

  const still = await getTask(A, t.id)
  assert.equal(still?.text, 'A 的私事')
  assert.equal(still?.status, 'working')
})

test('tasks: the owner does not see other users’ tasks, and they do not see the owner’s old (userId null) ones', async () => {
  rows.push({ id: 'legacy', userId: null, agent: 'mail', action: 'task', target: 'working', detail: JSON.stringify({ text: 'owner legacy' }), createdAt: new Date() })
  await createTask(A, 'mail', 'alice task')
  assert.deepEqual((await listTasks(OWNER)).map((x) => x.text), ['owner legacy'])
  assert.deepEqual((await listTasks(A)).map((x) => x.text), ['alice task'])
  assert.equal(await getTask(A, 'legacy'), null)
})

test('engine: B’s engine claims only B’s tasks, and cannot answer A’s', async () => {
  const ta = await createTask(A, 'mail', 'for alice engine')
  const tb = await createTask(B, 'mail', 'for bob engine')
  await queueForEngine(A, ta)
  await queueForEngine(B, tb)

  const gotB = await claim(B, '1', 'bob-pc')
  assert.deepEqual(gotB.map((c: any) => c.id), [tb.id])
  // nothing of A's went to B's engine, not even in the messages it carries
  assert.ok(!JSON.stringify(gotB).includes('for alice engine'))

  assert.equal(await finish(B, ta.id, 'done', 'B answering A'), null)
  assert.equal((await getTask(A, ta.id))?.reply, undefined)

  const gotA = await claim(A, '1', 'alice-pc')
  assert.deepEqual(gotA.map((c: any) => c.id), [ta.id])
  assert.equal((await finish(A, ta.id, 'done', 'ok'))?.status, 'done')
})

test('engine: online status is per user', async () => {
  await claim(A, '1', 'alice-pc')
  assert.equal(await engineOnline(A), true)
  assert.equal(await engineOnline(B), false)
  assert.equal(await engineOnline(OWNER), false)
})

test('engine jobs: B’s engine cannot claim or finish the owner’s brief job', async () => {
  await queueJob(OWNER, 'brief', 'brief1', '写今天的早报', [{ role: 'user', content: 'owner facts' }])
  const gotB = await claim(B, '1', 'bob-pc')
  assert.equal(gotB.length, 0)
  const job = rows.find((r) => r.action === 'enginejob')!
  assert.equal(await finishJob(B, job.id), null)
  const gotOwner = await claim(OWNER, '1', 'nas')
  assert.equal(gotOwner.length, 1)
  assert.equal((await finishJob(OWNER, job.id))?.ref, 'brief1')
})

test('activity: each user sees only their own 动态; owner-only system lines stay with the owner', async () => {
  await logActivity('mail', 'done', 'alice line', { userId: A })
  await logActivity('ops', 'done', 'owner system line') // mail sync, revenue… write no user
  await engineEvent(B, 'mail', 'done', 'bob line')

  assert.deepEqual((await recentActivity(A)).map((e: any) => e.text), ['alice line'])
  assert.deepEqual((await recentActivity(B)).map((e: any) => e.text), ['bob line'])
  assert.deepEqual((await recentActivity(OWNER)).map((e: any) => e.text), ['owner system line'])
})

// ── per-user engine keys (lib/live/engine-key.ts) ──

const { keys } = await import('./support/fake-db')
const { createEngineKey, listEngineKeys, revokeEngineKey, userForEngineToken, hashToken, MAX_ACTIVE_KEYS } = await import('@/lib/live/engine-key')

test('engine keys: only the SHA-256 is stored, and the token maps to its own user', async () => {
  const out = await createEngineKey(A, '家里的 NAS')
  assert.ok(!('error' in out))
  if ('error' in out) return
  assert.match(out.token, /^kero_[A-Za-z0-9_-]{43}$/)
  assert.equal(keys.length, 1)
  assert.equal(keys[0].tokenHash, hashToken(out.token))
  assert.ok(!JSON.stringify(keys).includes(out.token), 'the token itself is never stored')
  assert.ok(!JSON.stringify(await listEngineKeys(A)).includes(out.token), 'listing never shows a token')

  assert.equal(await userForEngineToken(out.token), A)
  assert.equal(await userForEngineToken(out.token.slice(0, -1) + (out.token.endsWith('A') ? 'B' : 'A')), null)
  assert.equal(await userForEngineToken('kero_short'), null)
  assert.equal(await userForEngineToken(''), null)
})

test('engine keys: B cannot see or revoke A’s key; a revoked key stops at once', async () => {
  const out = await createEngineKey(A)
  if ('error' in out) throw new Error(out.error)
  assert.deepEqual(await listEngineKeys(B), [])
  assert.equal(await revokeEngineKey(B, out.key.id), false)
  assert.equal(await userForEngineToken(out.token), A)

  assert.equal(await revokeEngineKey(A, out.key.id), true)
  assert.equal(await userForEngineToken(out.token), null)
  assert.deepEqual(await listEngineKeys(A), [])
  assert.equal(await revokeEngineKey(A, out.key.id), false)
})

test('engine keys: a user can hold at most a few live keys', async () => {
  for (let i = 0; i < MAX_ACTIVE_KEYS; i++) assert.ok(!('error' in (await createEngineKey(A))))
  assert.ok('error' in (await createEngineKey(A)))
  assert.ok(!('error' in (await createEngineKey(B))), 'B has their own allowance')
})

test('engine keys: A’s token drives only A’s engine', async () => {
  const out = await createEngineKey(A)
  if ('error' in out) throw new Error(out.error)
  const tb = await createTask(B, 'mail', 'bob private')
  await queueForEngine(B, tb)
  const who = await userForEngineToken(out.token)
  assert.equal(who, A)
  assert.deepEqual(await claim(who!, '1', 'alice-pc'), [])
  assert.equal(await engineOnline(B), false)
})

test('engine route: a bad, missing or revoked token is refused; a good one only reaches its own user', async () => {
  const { POST } = await import('@/app/api/live/engine/route')
  const call = (auth: string | null, body: unknown) =>
    POST(new Request('https://office.test/api/live/engine', { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) }) as any)

  assert.equal((await call(null, { op: 'claim' })).status, 401)
  assert.equal((await call('Bearer kero_' + 'x'.repeat(43), { op: 'claim' })).status, 401)

  const out = await createEngineKey(B)
  if ('error' in out) throw new Error(out.error)
  const ta = await createTask(A, 'mail', 'alice private')
  await queueForEngine(A, ta)
  const tb = await createTask(B, 'mail', 'bob task')
  await queueForEngine(B, tb)

  const r = await call(`Bearer ${out.token}`, { op: 'claim', version: '0.3.0', host: 'bob-nas' })
  assert.equal(r.status, 200)
  const j = await r.json()
  assert.deepEqual(j.tasks.map((t: any) => t.id), [tb.id])
  assert.ok(!JSON.stringify(j).includes('alice private'))
  assert.equal((await call(`Bearer ${out.token}`, { op: 'result', id: ta.id, status: 'done', reply: 'x' })).status, 409)

  await revokeEngineKey(B, out.key.id)
  assert.equal((await call(`Bearer ${out.token}`, { op: 'claim' })).status, 401)
})

// ── claude.ai project sync: events-only keys and per-thread activity ──

test('events key: may post events (with project and thread) and ping, nothing else', async () => {
  const { POST } = await import('@/app/api/live/engine/route')
  const call = (auth: string, body: unknown) =>
    POST(new Request('https://office.test/api/live/engine', { method: 'POST', headers: { 'content-type': 'application/json', authorization: auth }, body: JSON.stringify(body) }) as any)

  const out = await createEngineKey(A, undefined, 'events')
  if ('error' in out) throw new Error(out.error)
  assert.match(out.token, /^keroev_[A-Za-z0-9_-]{43}$/)
  const [view] = await listEngineKeys(A)
  assert.equal(view.scope, 'events')
  assert.equal(view.hint, out.token.slice(-4))

  const tb = await createTask(A, 'mail', 'alice task')
  await queueForEngine(A, tb)
  assert.equal((await call(`Bearer ${out.token}`, { op: 'claim' })).status, 403)
  assert.equal((await call(`Bearer ${out.token}`, { op: 'result', id: tb.id, status: 'done', reply: 'x' })).status, 403)
  assert.equal((await call(`Bearer ${out.token}`, { op: 'job', id: 'x', text: 'x' })).status, 403)
  assert.equal(await engineOnline(A), false, 'an events key is not an engine heartbeat')
  assert.equal((await call(`Bearer ${out.token}`, { op: 'ping' })).status, 200)

  const r = await call(`Bearer ${out.token}`, { op: 'event', team: 'art', kind: 'start', text: '做青蛙模型', project: '美术工坊', thread: 'Tripo 新动物' })
  assert.equal(r.status, 200)
  const [ev] = await recentActivity(A)
  assert.equal(ev.project, '美术工坊')
  assert.equal(ev.thread, 'Tripo 新动物')
  assert.deepEqual(await recentActivity(B), [])

  // the prefix is part of the hashed token: swapping it does not turn an events key into an engine key
  assert.equal((await call(`Bearer kero_${out.token.slice('keroev_'.length)}`, { op: 'claim' })).status, 401)
})

test('activity: one thread finishing does not stand the animal up while another thread is working; needs_you waits', async () => {
  const { isWorking, waitingOn } = await import('@/lib/live/activity')
  const now = Date.now()
  const at = (minAgo: number) => new Date(now - minAgo * 60_000)
  const rows: any[] = [
    { team: 'art', kind: 'done', text: 'b done', project: '美术工坊', thread: 'B', at: at(10) },
    { team: 'art', kind: 'start', text: 'a start', project: '美术工坊', thread: 'A', at: at(40) },
  ]
  assert.equal(isWorking('art', rows, now), true, 'thread A is still going (thread starts last an hour)')
  assert.equal(isWorking('art', rows.slice(0, 1), now), false)
  assert.equal(waitingOn('art', rows, now), null)

  const waiting = [{ team: 'ops', kind: 'needs_you', text: '要你插 U 盘', project: '技术组', thread: '装引擎', at: at(5) }, ...rows]
  assert.equal(waitingOn('ops', waiting as any, now)?.thread, '装引擎')
  const answered = [{ team: 'ops', kind: 'start', text: '继续装', project: '技术组', thread: '装引擎', at: at(1) }, ...waiting]
  assert.equal(waitingOn('ops', answered as any, now), null)
})
