import { db } from '@/lib/db'
import { currentMode, revenueCatApps, stripeConfig, type Mode } from './config'
import { addMonths, monthOf, monthStart, periodLabel, periodMonths, previousAnchor, type Period } from './time'

export type Money = { gross: number; tax: number; fee: number; net: number }
export type Cat = 'project' | 'care' | 'app'
const CATS: Cat[] = ['project', 'care', 'app']

const zero = (): Money => ({ gross: 0, tax: 0, fee: 0, net: 0 })
const add = (a: Money, e: Money) => {
  a.gross += e.gross
  a.tax += e.tax
  a.fee += e.fee
  a.net += e.net
}

export function parsePeriod(p: string | null, a: string | null): { period: Period; anchor: string } {
  const period: Period = p === 'quarter' || p === 'year' ? p : 'month'
  const anchor = a && /^\d{4}-(0[1-9]|1[0-2])$/.test(a) ? a : monthOf(new Date())
  return { period, anchor }
}

function range(period: Period, anchor: string) {
  const months = periodMonths(period, anchor)
  return { months, from: monthStart(months[0]), to: monthStart(addMonths(months[months.length - 1], 1)) }
}

export async function entriesIn(mode: Mode, from: Date, to: Date) {
  return db.revenueEntry.findMany({ where: { mode, occurredAt: { gte: from, lt: to } }, orderBy: { occurredAt: 'desc' } })
}

function totals(rows: { category: string; gross: number; tax: number; fee: number; net: number }[]) {
  const all = zero()
  const by: Record<Cat | 'fee', Money> = { project: zero(), care: zero(), app: zero(), fee: zero() }
  for (const r of rows) {
    add(all, r)
    add(by[(r.category as Cat | 'fee')] ?? by.project, r)
  }
  return { all, by }
}

type Sub = { mrr: number; startedAt: Date; endedAt: Date | null; status: string }
const activeAt = (s: Sub, t: Date) => s.startedAt <= t && (!s.endedAt || s.endedAt > t) && s.status !== 'trialing'
const careMrrAt = (subs: Sub[], t: Date) => subs.filter((s) => activeAt(s, t)).reduce((n, s) => n + s.mrr, 0)

export async function report(period: Period, anchor: string) {
  const mode = currentMode()
  const stripe = stripeConfig()
  const setup = {
    stripe: stripe.ok ? 'ok' : stripe.error ? stripe.error : 'missing',
    apps: revenueCatApps().map((a) => a.name),
  }
  if (!mode) return { mode: null, setup }

  const cur = range(period, anchor)
  const prevAnchor = previousAnchor(period, anchor)
  const prev = range(period, prevAnchor)
  const now = new Date()
  const curEnd = cur.to < now ? cur.to : now
  const prevEnd = prev.to

  // Trend: the 12 months ending with this period (a year view shows that year).
  const lastMonth = cur.months[cur.months.length - 1]
  const trendMonths = period === 'year' ? cur.months : Array.from({ length: 12 }, (_, i) => addMonths(lastMonth, i - 11))
  const trendFrom = monthStart(trendMonths[0])
  const trendTo = monthStart(addMonths(trendMonths[11], 1))

  const [rows, prevRows, trendRows, subs, open, appMonths, syncs] = await Promise.all([
    entriesIn(mode, cur.from, cur.to),
    entriesIn(mode, prev.from, prev.to),
    db.revenueEntry.findMany({
      where: { mode, occurredAt: { gte: trendFrom, lt: trendTo }, category: { in: CATS } },
      select: { occurredAt: true, category: true, gross: true, net: true },
    }),
    db.revenueSubscription.findMany({ where: { mode }, orderBy: { startedAt: 'desc' } }),
    db.revenueOpenInvoice.findMany({ where: { mode }, orderBy: { createdAt: 'desc' } }),
    db.revenueAppMonth.findMany({ where: { mode, month: { lte: lastMonth } }, orderBy: { month: 'desc' } }),
    db.revenueSync.findMany(),
  ])

  const t = totals(rows)
  const p = totals(prevRows)

  // Trend, stacked by category (gross, tax excluded)
  const trend = trendMonths.map((m) => ({ month: m, project: 0, care: 0, app: 0 }))
  const idx = new Map(trendMonths.map((m, i) => [m, i]))
  for (const r of trendRows) {
    const i = idx.get(monthOf(r.occurredAt))
    if (i !== undefined && (CATS as string[]).includes(r.category)) trend[i][r.category as Cat] += r.gross
  }

  // Apps: money in the period, and the latest numbers up to the period's end
  const appNames = Array.from(new Set(appMonths.map((a) => a.app)))
  const appMrrAt = (end: string) =>
    appNames.reduce((n, app) => n + (appMonths.find((a) => a.app === app && a.month <= end && a.mrr !== null)?.mrr ?? 0), 0)
  const apps = appNames.map((app) => {
    const money = zero()
    for (const r of rows) if (r.category === 'app' && r.party === app) add(money, r)
    const latest = appMonths.find((a) => a.app === app && cur.months.includes(a.month)) ?? null
    const inPeriod = appMonths.filter((a) => a.app === app && cur.months.includes(a.month))
    const refunds = inPeriod.reduce((n, a) => n + (a.refunds ?? 0), 0)
    return {
      app,
      ...money,
      mrr: latest?.mrr ?? null,
      actives: latest?.actives ?? null,
      trials: latest?.trials ?? null,
      trialConversion: latest?.trialConversion ?? null,
      refunds: inPeriod.some((a) => a.refunds !== null) ? refunds : null,
      refundRate: latest?.refundRate ?? null,
    }
  })

  // Monthly care
  const careMrr = careMrrAt(subs, curEnd)
  const care = {
    mrr: careMrr,
    prevMrr: careMrrAt(subs, prevEnd),
    active: subs.filter((s) => activeAt(s, curEnd)).length,
    started: subs.filter((s) => s.startedAt >= cur.from && s.startedAt < cur.to).length,
    churned: subs.filter((s) => s.endedAt && s.endedAt >= cur.from && s.endedAt < cur.to).length,
    churnedMrr: subs.filter((s) => s.endedAt && s.endedAt >= cur.from && s.endedAt < cur.to).reduce((n, s) => n + s.mrr, 0),
    subs: subs.map((s) => ({ id: s.id, customer: s.customer, plan: s.plan, mrr: s.mrr, status: s.status, startedAt: s.startedAt, endedAt: s.endedAt })),
    ...t.by.care,
  }
  const lastPrevMonth = prev.months[prev.months.length - 1]

  // Website projects, by client and project
  const projMap = new Map<string, { party: string; project: string | null; kinds: string[]; last: Date } & Money>()
  for (const r of rows) {
    if (r.category !== 'project') continue
    const k = `${r.party}\u0000${r.project ?? ''}`
    const g = projMap.get(k) ?? { party: r.party, project: r.project, kinds: [], last: r.occurredAt, ...zero() }
    add(g, r)
    if (!g.kinds.includes(r.kind)) g.kinds.push(r.kind)
    if (r.occurredAt > g.last) g.last = r.occurredAt
    projMap.set(k, g)
  }

  return {
    mode,
    setup,
    period,
    anchor,
    label: periodLabel(period, anchor),
    prevLabel: periodLabel(period, prevAnchor),
    prevAnchor,
    totals: t.all,
    prevTotals: p.all,
    byCategory: { project: t.by.project, care: t.by.care, app: t.by.app, fee: t.by.fee },
    prevByCategory: { project: p.by.project, care: p.by.care, app: p.by.app, fee: p.by.fee },
    // Sales tax you collected through Stripe (Maryland) vs. taxes the app stores collected and file themselves
    salesTax: rows.filter((r) => r.source === 'stripe').reduce((n, r) => n + r.tax, 0),
    storeTax: rows.filter((r) => r.source === 'revenuecat').reduce((n, r) => n + r.tax, 0),
    mrr: { care: careMrr, app: appMrrAt(lastMonth), total: careMrr + appMrrAt(lastMonth) },
    prevMrr: { care: care.prevMrr, app: appMrrAt(lastPrevMonth), total: care.prevMrr + appMrrAt(lastPrevMonth) },
    trend,
    projects: Array.from(projMap.values()).sort((a, b) => b.last.getTime() - a.last.getTime()),
    care,
    apps,
    recent: rows.slice(0, 60).map((r) => ({
      id: r.id,
      at: r.occurredAt,
      source: r.source,
      category: r.category,
      kind: r.kind,
      party: r.party,
      project: r.project,
      currency: r.currency,
      gross: r.gross,
      tax: r.tax,
      fee: r.fee,
      net: r.net,
      ref: r.ref,
    })),
    open: open.map((o) => ({ ...o })),
    sync: syncs
      .filter((s) => s.id === 'demo' ? mode === 'demo' : mode !== 'demo')
      .map((s) => ({ source: s.id, lastOkAt: s.lastOkAt, lastRunAt: s.lastRunAt, error: s.lastError, running: Boolean(s.runningAt) })),
  }
}

export type Report = Awaited<ReturnType<typeof report>>
