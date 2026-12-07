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
  await logActivity('ops', 'done', 'owner system line') // mail sync, revenue, bridge… write no user
  await engineEvent(B, 'mail', 'done', 'bob line')

  assert.deepEqual((await recentActivity(A)).map((e: any) => e.text), ['alice line'])
  assert.deepEqual((await recentActivity(B)).map((e: any) => e.text), ['bob line'])
  assert.deepEqual((await recentActivity(OWNER)).map((e: any) => e.text), ['owner system line'])
})
