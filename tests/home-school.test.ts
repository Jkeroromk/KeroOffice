// /api/home/school: Luna (豆豆) gets today's and tomorrow's classes from 墨白, with changes applied, and only with
// a home key, only for that key's own user. Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.ALLOWED_USER_ID = 'user_owner'
process.env.SCHOOL_TZ = 'America/New_York'

const { reset } = await import('./support/fake-db')
const C = await import('@/lib/school/classes')
const { createEngineKey } = await import('@/lib/live/engine-key')
const { GET } = await import('@/app/api/home/school/route')

beforeEach(() => reset())

const ask = (key: string) => GET(new Request(`https://office.test/api/home/school?key=${key}`))

test('classes today and tomorrow, a canceled one said as such, only for the key\'s own user', async () => {
  const today = C.todayKey()
  const tomorrow = C.addDays(today, 1)
  const every = [0, 1, 2, 3, 4, 5, 6]
  const cs = (await C.createClass('user_owner', C.parseClass({ title: 'CS 101', location: 'Hall 2', weekdays: every, start: '09:30', end: '10:45' }) as any)) as any
  await C.createClass('user_owner', C.parseClass({ title: 'Art', weekdays: every, start: '08:00', end: '09:00' }) as any)
  await C.saveChange('user_owner', C.parseChange({ kind: 'cancel', classId: cs.id, date: tomorrow }) as any)
  await C.createClass('user_alice', C.parseClass({ title: 'Alice only', weekdays: every, start: '07:00', end: '08:00' }) as any)

  const home = (await createEngineKey('user_owner', 'luna', 'home')) as any
  const ev = (await createEngineKey('user_owner', 'cloud', 'events')) as any
  assert.equal((await ask(ev.token)).status, 401)
  assert.equal((await ask('kerohome_nope')).status, 401)

  const j = await (await ask(home.token)).json()
  assert.deepEqual(j.today.map((c: any) => c.title), ['Art', 'CS 101'])
  assert.equal(j.tomorrow.find((c: any) => c.title === 'CS 101').status, 'canceled')
  assert.equal(j.canvas, 'off') // no Canvas set up in tests
  assert.match(j.speech, /今天有 2 节课：08:00 Art；09:30 CS 101（Hall 2）/)
  assert.match(j.speech, /明天有 1 节课：08:00 Art，CS 101停课/)
  assert.ok(!JSON.stringify(j).includes('Alice only'))
  // tomorrow's first class that still happens is Art at 08:00 New York time, as ISO for HA
  assert.equal(new Date(j.tomorrowFirst).toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' }), '08:00')
  assert.ok(j.next && ['Art', 'CS 101'].includes(j.next.title))
  assert.equal(j.today[0].startsAt, j.todayFirst)
})
