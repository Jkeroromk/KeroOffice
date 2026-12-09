import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classesFromIcs } from '@/lib/school/import'

const ics = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}END:VCALENDAR\r\n`

test('weekly events become classes, in the school time zone', () => {
  const out = classesFromIcs(
    ics(
      'BEGIN:VEVENT\r\nSUMMARY:CS 101\\, Lecture\r\nLOCATION:Hall 2\r\nDTSTART;TZID=America/New_York:20270119T093000\r\nDTEND;TZID=America/New_York:20270119T104500\r\nRRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270505T035959Z\r\nEND:VEVENT\r\n' +
        // the same class written in UTC (14:30Z = 9:30 in New York in January)
        'BEGIN:VEVENT\r\nSUMMARY:MATH 2\r\nDTSTART:20270118T143000Z\r\nDTEND:20270118T152000Z\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\n' +
        'BEGIN:VEVENT\r\nSUMMARY:Midterm\r\nDTSTART:20270301T140000Z\r\nDTEND:20270301T160000Z\r\nEND:VEVENT\r\n',
    ),
    'America/New_York',
  )
  assert.ok(!('error' in out))
  assert.deepEqual(out.classes, [
    { title: 'CS 101, Lecture', location: 'Hall 2', weekdays: [2, 4], start: '09:30', end: '10:45', from: '2027-01-19', until: '2027-05-04' },
    { title: 'MATH 2', location: null, weekdays: [1], start: '09:30', end: '10:20', from: '2027-01-18', until: null },
  ])
  assert.match(out.note ?? '', /1 个单次/)
})

test('the same class split into one event per day is merged', () => {
  const ev = (date: string, by: string) => `BEGIN:VEVENT\r\nSUMMARY:BIO 1\r\nDTSTART:${date}T090000\r\nDTEND:${date}T100000\r\nRRULE:FREQ=WEEKLY;BYDAY=${by}\r\nEND:VEVENT\r\n`
  const out = classesFromIcs(ics(ev('20270118', 'MO') + ev('20270120', 'WE')), 'America/New_York')
  assert.ok(!('error' in out))
  assert.equal(out.classes.length, 1)
  assert.deepEqual(out.classes[0].weekdays, [1, 3])
})

test('not a calendar, or nothing weekly', () => {
  assert.ok('error' in classesFromIcs('hello'))
  assert.ok('error' in classesFromIcs(ics('BEGIN:VEVENT\r\nSUMMARY:Exam\r\nDTSTART:20270301T140000Z\r\nDTEND:20270301T160000Z\r\nEND:VEVENT\r\n')))
})

test("a model's answer: fenced JSON, day names and 12-hour times are cleaned up, bad rows dropped", async () => {
  const { classesFromAnswer, weekdaysOf, timeOf } = await import('@/lib/school/import')
  assert.deepEqual(weekdaysOf('MWF'), [1, 3, 5])
  assert.deepEqual(weekdaysOf('TTh'), [2, 4])
  assert.deepEqual(weekdaysOf(['周二', 'Thu']), [2, 4])
  assert.deepEqual(weekdaysOf([7, 1]), [0, 1])
  assert.equal(timeOf('1:05 PM'), '13:05')
  assert.equal(timeOf('9:30'), '09:30')
  const out = classesFromAnswer(
    'Here you go:\n```json\n{"classes":[{"title":"CS 2110","location":"","weekdays":"MW","start":"9:30 AM","end":"10:45 AM","from":"","until":""},' +
      '{"title":"CS 2110","location":"","weekdays":[1,3],"start":"09:30","end":"10:45","from":"","until":""},' +
      '{"title":"","weekdays":[2],"start":"11:00","end":"12:00"}],"note":"有一门看不清"}\n```',
  )
  assert.ok(!('error' in out))
  assert.deepEqual(out.classes, [{ title: 'CS 2110', location: null, weekdays: [1, 3], start: '09:30', end: '10:45', from: null, until: null }])
  assert.equal(out.note, '有一门看不清')
  assert.ok('error' in classesFromAnswer('sorry, I cannot read this'))
  assert.deepEqual(classesFromAnswer('{"classes":[],"note":"这不是课表"}'), { error: '这不是课表' })
})
