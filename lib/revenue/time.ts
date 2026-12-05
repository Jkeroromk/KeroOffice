import { REVENUE_TZ } from './config'

/** Months are counted in the business's own time zone (REVENUE_TZ), not UTC. */

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: REVENUE_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function parts(d: Date): Record<string, number> {
  const out: Record<string, number> = {}
  for (const p of fmt.formatToParts(d)) if (p.type !== 'literal') out[p.type] = Number(p.value)
  return out
}

/** 'YYYY-MM' of an instant, in REVENUE_TZ. */
export function monthOf(d: Date): string {
  const p = parts(d)
  return `${p.year}-${String(p.month).padStart(2, '0')}`
}

/** 'YYYY-MM-DD' of an instant, in REVENUE_TZ. */
export function dayOf(d: Date): string {
  const p = parts(d)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

/** The instant a local month begins (00:00 on the 1st in REVENUE_TZ). */
export function monthStart(month: string): Date {
  const [y, m] = month.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, 1)
  // Offset of the zone at that moment: local wall time minus UTC.
  const p = parts(new Date(guess))
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  const first = guess - (wall - guess)
  // Re-check once across a DST edge.
  const p2 = parts(new Date(first))
  const wall2 = Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute, p2.second)
  return new Date(guess - (wall2 - first))
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const i = y * 12 + (m - 1) + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

/** Months from `a` to `b`, both included. */
export function monthsBetween(a: string, b: string): string[] {
  const out: string[] = []
  for (let m = a; m <= b && out.length < 600; m = addMonths(m, 1)) out.push(m)
  return out
}

/** Last calendar day of a month, 'YYYY-MM-DD'. */
export function lastDay(month: string): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${month}-${String(d).padStart(2, '0')}`
}

export type Period = 'month' | 'quarter' | 'year'

/** The months of the period that contains `anchor` ('YYYY-MM'). */
export function periodMonths(period: Period, anchor: string): string[] {
  const [y, m] = anchor.split('-').map(Number)
  if (period === 'year') return monthsBetween(`${y}-01`, `${y}-12`)
  if (period === 'quarter') {
    const q0 = Math.floor((m - 1) / 3) * 3 + 1
    const a = `${y}-${String(q0).padStart(2, '0')}`
    return monthsBetween(a, addMonths(a, 2))
  }
  return [anchor]
}

/** The same kind of period just before. */
export function previousAnchor(period: Period, anchor: string): string {
  return addMonths(anchor, period === 'year' ? -12 : period === 'quarter' ? -3 : -1)
}

export function periodLabel(period: Period, anchor: string): string {
  const [y, m] = anchor.split('-').map(Number)
  if (period === 'year') return `${y} 年`
  if (period === 'quarter') return `${y} 年第 ${Math.floor((m - 1) / 3) + 1} 季度`
  return `${y} 年 ${m} 月`
}
