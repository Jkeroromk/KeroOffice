// Luna HUD (lib/home/luna.ts): what Home Assistant may send, that lines and state stay with the key's own user,
// and which class the HUD shows next. Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.ALLOWED_USER_ID = 'user_owner'
process.env.SCHOOL_TZ = 'America/New_York'

const { reset, lunaStates } = await import('./support/fake-db')
const L = await import('@/lib/home/luna')
const { POST } = await import('@/app/api/home/luna/route')
const { createEngineKey } = await import('@/lib/live/engine-key')

const A = 'user_alice'
const B = 'user_bob'
beforeEach(() => reset())

test('parsePush checks each part and refuses an empty body', () => {
  assert.ok('error' in L.parsePush(null))
  assert.ok('error' in L.parsePush({}))
  assert.ok('error' in L.parsePush({ say: { who: 'boss', text: 'hi' } }))
  assert.ok('error' in L.parsePush({ say: { who: 'luna', text: '   ' } }))
  assert.ok('error' in L.parsePush({ status: 'dancing' }))
  assert.ok('error' in L.parsePush({ weather: { text: '晴' } }))
  assert.ok('error' in L.parsePush({ voice: { used: 5, limit: 0 } }))
  const ok = L.parsePush({
    say: { who: 'user', text: ' 幫我把 living room 的燈關掉 ', ref: 'r1' },
    home: { lights: ['卧室', 7, ''], openings: [], leaks: null, lowBattery: [{ name: '门锁', pct: '15.4' }, { name: 'x' }] },
    weather: { temp: '3.6', text: '晴', low: -1, high: 7 },
    voice: { used: 11400, limit: 30000, resetAt: 1767225600 },
  }) as any
  assert.deepEqual(ok.say, { who: 'me', text: '幫我把 living room 的燈關掉', ref: 'r1' })
  assert.deepEqual(ok.home, { lights: ['卧室'], openings: [], leaks: [], lowBattery: [{ name: '门锁', pct: 15 }] })
  assert.equal(ok.weather.temp, 4)
  assert.equal(ok.voice.resetAt, '2026-01-01T00:00:00.000Z')
})

test('lines and state stay with their user; a repeated ref replaces the line', async () => {
  await L.savePush(A, { say: { who: 'me', text: '明天几点有课？', ref: null } })
  await L.savePush(A, { say: { who: 'luna', text: '明早 8:30', ref: 'a1' } })
  await L.savePush(A, { say: { who: 'luna', text: '明早 8:30 有 Calculus II。', ref: 'a1' } })
  await L.savePush(B, { say: { who: 'me', text: 'bob here', ref: null }, home: { lights: ['x'], openings: [], leaks: [], lowBattery: [] } })
  const a = await L.hudSnapshot(A)
  assert.deepEqual(a.lines.map((l) => `${l.who}:${l.text}`), ['me:明天几点有课？', 'luna:明早 8:30 有 Calculus II。'])
  assert.equal(a.status, 'speaking')
  assert.equal(a.home, null)
  const b = await L.hudSnapshot(B)
  assert.deepEqual(b.lines.map((l) => l.text), ['bob here'])
  assert.deepEqual(b.home?.lights, ['x'])
})

test('a status HA never cleared falls back to idle', async () => {
  await L.savePush(A, { status: 'speaking' })
  lunaStates[0].updatedAt = new Date(Date.now() - 5 * 60_000)
  assert.equal((await L.hudSnapshot(A)).status, 'idle')
})

test('pickNextClass: the rest of today, else tomorrow; canceled ones skipped', () => {
  const m = (date: string, start: string, end: string, title: string, status = 'normal') => ({ key: title, classId: null, changeId: null, date, title, location: null, start, end, status }) as any
  const meetings = [m('2027-01-12', '08:30', '09:45', 'Calc'), m('2027-01-12', '13:00', '14:00', 'Art', 'canceled'), m('2027-01-13', '10:00', '11:00', 'CS')]
  assert.deepEqual(L.pickNextClass(meetings, '2027-01-12', '07:00'), { day: 'today', start: '08:30', title: 'Calc', location: null, count: 1 })
  assert.equal(L.pickNextClass(meetings, '2027-01-12', '10:00')?.title, 'CS')
  assert.equal(L.pickNextClass(meetings, '2027-01-13', '12:00'), null)
})

test('the push route takes only a home key, for its own user', async () => {
  const home = (await createEngineKey(A, 'Luna', 'home')) as any
  const engine = (await createEngineKey(A, 'pc', 'engine')) as any
  const post = (token: string, body: unknown) => POST(new Request('https://x/api/home/luna', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }))
  assert.equal((await post(engine.token, { status: 'idle' })).status, 401)
  assert.equal((await post('kerohome_nope', { status: 'idle' })).status, 401)
  assert.equal((await post(home.token, { status: 'nap' })).status, 400)
  assert.equal((await post(home.token, { say: { who: 'luna', text: '晚安' } })).status, 200)
  assert.deepEqual((await L.hudSnapshot(A)).lines.map((l) => l.text), ['晚安'])
  assert.equal((await L.hudSnapshot(B)).lines.length, 0)
})
