// 课表 (lib/school/classes.ts): the weekly schedule with one-day changes, the calendar feed Luna (Home Assistant)
// reads, and that each user and each kind of key only reaches what it should. Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.ALLOWED_USER_ID = 'user_owner'
process.env.SCHOOL_TZ = 'America/New_York'

const { reset } = await import('./support/fake-db')
const C = await import('@/lib/school/classes')
const { createEngineKey, userForEngineToken, tokenScope } = await import('@/lib/live/engine-key')

const A = 'user_alice'
const B = 'user_bob'

beforeEach(() => reset())

const cs = { id: 'cs', title: 'CS 101', location: 'Hall 2', weekdays: [1, 3], start: '09:30', end: '10:45', from: '2027-01-11', until: '2027-01-27' }
const art = { id: 'art', title: 'Art', location: null, weekdays: [3], start: '08:00', end: '09:00', from: null, until: null }

test('parseClass checks what a person types', () => {
  assert.deepEqual(C.parseClass({ title: ' CS  101 ', weekdays: [3, 1, 1, 9], start: '09:30', end: '10:45' }), { title: 'CS 101', location: null, weekdays: [1, 3], start: '09:30', end: '10:45', from: null, until: null })
  assert.ok('error' in C.parseClass({ title: '', weekdays: [1], start: '09:00', end: '10:00' }))
  assert.ok('error' in C.parseClass({ title: 'x', weekdays: [], start: '09:00', end: '10:00' }))
  assert.ok('error' in C.parseClass({ title: 'x', weekdays: [1], start: '9am', end: '10:00' }))
  assert.ok('error' in C.parseClass({ title: 'x', weekdays: [1], start: '10:00', end: '09:00' }))
  assert.ok('error' in C.parseClass({ title: 'x', weekdays: [1], start: '09:00', end: '10:00', from: '2027-02-01', until: '2027-01-01' }))
})

test('parseChange: cancel needs a class, extra needs a title and times, move needs something to change', () => {
  assert.deepEqual(C.parseChange({ kind: 'cancel', classId: 'cs', date: '2027-01-13' }), { classId: 'cs', date: '2027-01-13', kind: 'cancel', title: null, location: null, start: null, end: null })
  assert.ok('error' in C.parseChange({ kind: 'cancel', date: '2027-01-13' }))
  assert.ok('error' in C.parseChange({ kind: 'extra', date: '2027-01-13', title: '补课' }))
  assert.ok('error' in C.parseChange({ kind: 'move', classId: 'cs', date: '2027-01-13' }))
  assert.ok('error' in C.parseChange({ kind: 'drop', classId: 'cs', date: '2027-01-13' }))
  assert.equal((C.parseChange({ kind: 'move', classId: 'cs', date: '2027-01-13', location: 'Lab 5' }) as any).location, 'Lab 5')
})

test('expandClasses: weekdays within the term, with cancel / move / extra on single days', () => {
  const changes = [
    { id: 'c1', classId: 'cs', date: '2027-01-13', kind: 'cancel' as const, title: null, location: null, start: null, end: null },
    { id: 'c2', classId: 'cs', date: '2027-01-18', kind: 'move' as const, title: null, location: 'Lab 5', start: '13:00', end: '14:15' },
    { id: 'c3', classId: null, date: '2027-01-16', kind: 'extra' as const, title: '补课', location: null, start: '10:00', end: '11:00' },
  ]
  const m = C.expandClasses([cs, art], changes, '2027-01-04', '2027-01-20')
  // CS starts on 01-11 (term); Art every Wednesday
  assert.deepEqual(
    m.map((x) => `${x.date} ${x.start} ${x.title} ${x.status}`),
    [
      '2027-01-06 08:00 Art normal',
      '2027-01-11 09:30 CS 101 normal',
      '2027-01-13 08:00 Art normal',
      '2027-01-13 09:30 CS 101 canceled',
      '2027-01-16 10:00 补课 extra',
      '2027-01-18 13:00 CS 101 moved',
      '2027-01-20 08:00 Art normal',
      '2027-01-20 09:30 CS 101 normal',
    ],
  )
  assert.equal(m.find((x) => x.status === 'moved')!.location, 'Lab 5')
  assert.equal(C.expandClasses([cs], [], '2027-01-28', '2027-02-10').length, 0) // after the term
})

test('the feed: UTC times in the school time zone, canceled left out, text escaped, lines folded', () => {
  const m = C.expandClasses([{ ...cs, title: '数据结构, 第二部分; 很长很长很长很长很长很长很长很长很长很长很长很长很长的课名' }], [{ id: 'c1', classId: 'cs', date: '2027-01-13', kind: 'cancel', title: null, location: null, start: null, end: null }], '2027-01-11', '2027-01-13')
  const ics = C.classesIcs(m, { tz: 'America/New_York', now: Date.UTC(2027, 0, 1) })
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/)
  assert.match(ics, /END:VCALENDAR\r\n$/)
  assert.equal(ics.match(/BEGIN:VEVENT/g)?.length, 1) // 01-13 canceled
  assert.match(ics, /DTSTART:20270111T143000Z/) // 09:30 EST = 14:30 UTC
  assert.match(ics, /DTEND:20270111T154500Z/)
  assert.match(ics, /UID:cs@2027-01-11@kerooffice/)
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, line)
  const unfolded = ics.replace(/\r\n /g, '')
  assert.match(unfolded, /SUMMARY:数据结构\\, 第二部分\\; 很长/)
})

test('daylight saving: the same 09:30 class is 13:30 UTC in summer', () => {
  assert.equal(new Date(C.at('2027-07-07', '09:30', 'America/New_York')).toISOString(), '2027-07-07T13:30:00.000Z')
})

test('each user only sees and changes their own classes', async () => {
  const a = (await C.createClass(A, C.parseClass({ title: 'CS', weekdays: [1], start: '09:00', end: '10:00' }) as any)) as any
  assert.equal((await C.listClasses(B)).length, 0)
  assert.equal(await C.updateClass(B, a.id, { ...a, title: 'hacked' }), null)
  assert.equal(await C.deleteClass(B, a.id), false)
  assert.ok('error' in (await C.saveChange(B, { classId: a.id, date: '2027-01-11', kind: 'cancel', title: null, location: null, start: null, end: null })))
  const ch = (await C.saveChange(A, { classId: a.id, date: '2027-01-11', kind: 'cancel', title: null, location: null, start: null, end: null })) as any
  assert.equal(await C.deleteChange(B, ch.id), false)
  // a second change on the same day replaces the first
  await C.saveChange(A, { classId: a.id, date: '2027-01-11', kind: 'move', title: null, location: 'Lab', start: null, end: null })
  const m = await C.meetingsBetween(A, '2027-01-11', '2027-01-11')
  assert.deepEqual(m.map((x) => x.status), ['moved'])
  assert.deepEqual(await C.meetingsBetween(B, '2027-01-11', '2027-01-11'), [])
  assert.equal(await C.deleteClass(A, a.id), true)
  assert.deepEqual(await C.meetingsBetween(A, '2027-01-11', '2027-01-11'), [])
})

test('a home key reads only the class feed: the engine refuses it, and engine keys do not open the feed', async () => {
  const home = (await createEngineKey(A, 'Luna', 'home')) as any
  const engine = (await createEngineKey(A, 'pc', 'engine')) as any
  assert.ok(home.token.startsWith('kerohome_'))
  assert.equal(tokenScope(home.token), 'home')
  assert.equal(home.key.scope, 'home')
  assert.equal(await userForEngineToken(home.token), null) // the engine route's default: engine + events only
  assert.equal(await userForEngineToken(home.token, ['home']), A)
  assert.equal(await userForEngineToken(engine.token, ['home']), null)
})
