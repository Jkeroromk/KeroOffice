// 栗子's notebook (lib/money/notebook.ts): what 蜜柚 hands over from mail (bills with a due date, appointments),
// what counts as done, when 栗子 pushes, and that one user's notebook is never another's. Run: npm test
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.ALLOWED_USER_ID = 'user_owner'
process.env.SCHOOL_TZ = 'America/New_York'

const { reset, mails, rows } = await import('./support/fake-db')
const N = await import('@/lib/money/notebook')

const A = 'user_alice'
const B = 'user_bob'
// 2027-03-10 15:00 in New York (a Wednesday)
const NOW = Date.parse('2027-03-10T19:00:00Z')

beforeEach(() => reset())

test('parseDue keeps a real bill and an appointment, cut to what is safe', () => {
  assert.deepEqual(N.parseDue({ kind: 'pay', what: '信用卡还款 · Chase', amount: '$1,204.50', date: '2027-03-13', auto: false }, NOW), {
    kind: 'pay',
    what: '信用卡还款 · Chase',
    amount: '$1,204.50',
    date: '2027-03-13',
  })
  assert.deepEqual(N.parseDue({ kind: 'appt', what: '牙医复诊', date: '2027-03-11', time: '09:30', place: 'Smile Dental' }, NOW), {
    kind: 'appt',
    what: '牙医复诊',
    date: '2027-03-11',
    time: '09:30',
    place: 'Smile Dental',
  })
})

test('parseDue drops guesses, card numbers and odd amounts', () => {
  assert.equal(N.parseDue(null, NOW), null)
  assert.equal(N.parseDue({ kind: 'refund', what: 'x', date: '2027-03-13' }, NOW), null)
  assert.equal(N.parseDue({ kind: 'pay', what: '水费', date: 'next Friday' }, NOW), null)
  assert.equal(N.parseDue({ kind: 'pay', what: '水费', date: '2025-01-01' }, NOW), null) // long past: a misread
  assert.equal(N.parseDue({ kind: 'pay', what: '水费', date: '2029-01-01' }, NOW), null) // too far ahead
  assert.equal(N.parseDue({ kind: 'pay', what: '', date: '2027-03-13' }, NOW), null)
  const card = N.parseDue({ kind: 'pay', what: 'Visa 尾号 4417 1234 5678 9012 还款', amount: 'pay now <a>', date: '2027-03-13' }, NOW)!
  assert.ok(!/\d{4}/.test(card.what), card.what)
  assert.equal(card.amount, undefined)
  assert.equal(N.parseDue({ kind: 'appt', what: '体检', date: '2027-03-12', time: '9am' }, NOW)!.time, undefined)
})

test('a bill is done when its mail is 已处理; an appointment once it has passed', async () => {
  mails.push({ id: 'm1', userId: A, labels: ['账单'], trashedAt: null }, { id: 'm2', userId: A, labels: ['预约'], trashedAt: null })
  await N.handToLizi(A, 'm1', { kind: 'pay', what: '电费', amount: '$80', date: '2027-03-12' })
  await N.handToLizi(A, 'm2', { kind: 'appt', what: '体检', date: '2027-03-10', time: '09:00' })
  let list = await N.notes(A, '2027-03-01', '2027-03-31', NOW)
  assert.deepEqual(list.map((n) => [n.what, n.done]), [['体检', true], ['电费', false]])
  assert.ok(N.isUrgent(list[1], NOW))
  mails[0].labels.push('已处理')
  list = await N.notes(A, '2027-03-01', '2027-03-31', NOW)
  assert.equal(list.find((n) => n.what === '电费')!.done, true)
})

test('蜜柚 → 栗子 handoff shows in the office feed, once per mail, with no amount', async () => {
  mails.push({ id: 'm1', userId: A, labels: ['账单'], trashedAt: null })
  const due = { kind: 'pay' as const, what: '车险保费', amount: '$612.00', date: '2027-03-20' }
  await N.handToLizi(A, 'm1', due)
  await N.handToLizi(A, 'm1', due) // relabelled: same row, no second event
  const events = rows.filter((r) => r.action === 'act')
  assert.equal(events.length, 1)
  assert.match(events[0].detail!, /交给栗子/)
  assert.ok(!events[0].detail!.includes('612'))
  assert.equal(rows.filter((r) => r.action === N.DUE_ACTION).length, 1)
})

test('reminders: a bill 3 days ahead, an appointment within a day, each pushed once', async () => {
  mails.push(
    { id: 'b3', userId: A, labels: [], trashedAt: null },
    { id: 'b9', userId: A, labels: [], trashedAt: null },
    { id: 'auto', userId: A, labels: [], trashedAt: null },
    { id: 'ap', userId: A, labels: [], trashedAt: null },
  )
  await N.handToLizi(A, 'b3', { kind: 'pay', what: '信用卡', date: '2027-03-13' })
  await N.handToLizi(A, 'b9', { kind: 'pay', what: '房租', date: '2027-03-19' })
  await N.handToLizi(A, 'auto', { kind: 'pay', what: '话费', date: '2027-03-13', auto: true })
  await N.handToLizi(A, 'ap', { kind: 'appt', what: '牙医', date: '2027-03-11', time: '10:00' })
  const first = await N.dueReminders(A, NOW)
  assert.deepEqual(first.map((n) => n.what).sort(), ['信用卡', '牙医'])
  assert.deepEqual(await N.dueReminders(A, NOW), [])
  // two days later the auto-charged one is a day out
  const later = await N.dueReminders(A, NOW + 2 * 86_400_000)
  assert.deepEqual(later.map((n) => n.what), ['话费'])
})

test("one user's notebook is never another's", async () => {
  mails.push({ id: 'ma', userId: A, labels: [], trashedAt: null })
  await N.handToLizi(A, 'ma', { kind: 'pay', what: '水费', date: '2027-03-15' })
  assert.equal((await N.notes(B, '2027-03-01', '2027-03-31', NOW)).length, 0)
  assert.equal((await N.dueReminders(B, NOW)).length, 0)
  // even a row pointing at B's id cannot borrow A's mail
  await N.handToLizi(B, 'ma', { kind: 'pay', what: '别人的', date: '2027-03-15' })
  assert.deepEqual((await N.notes(B, '2027-03-01', '2027-03-31', NOW)).map((n) => n.what), [])
})
