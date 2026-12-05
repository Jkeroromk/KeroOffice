import { db } from '@/lib/db'
import { addMonths, monthOf, monthStart, monthsBetween } from './time'

/**
 * REVENUE_DEMO=1: made-up numbers so the page can be looked at before any key exists.
 * Everything is stored under mode "demo" and replaced on each run; real data is never touched.
 * Names are invented.
 */

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const CLIENTS = ['Bloom Bakery', 'Harbor Dental', 'Chesapeake Yoga', 'Patapsco Plumbing', 'Old Line Coffee', 'Severn Law Office', 'Fells Point Florist']
const stripeFee = (c: number) => Math.round(c * 0.029) + 30
const DAY = 86_400_000

export async function seedDemo() {
  const mode = 'demo'
  const r = rng(20261205)
  const now = new Date()
  const thisMonth = monthOf(now)
  const months = monthsBetween(addMonths(thisMonth, -13), thisMonth)
  const entries: any[] = []
  const at = (m: string, day: number) => {
    const d = new Date(monthStart(m).getTime() + (day - 1) * DAY + 15 * 3_600_000)
    return d > now ? new Date(now.getTime() - 3_600_000) : d
  }
  const push = (e: any) => entries.push({ mode, source: 'stripe', currency: 'usd', paymentKey: e.id, ...e })

  // Website projects: a deposit, then the final payment a month or two later, sometimes an add-on.
  months.forEach((m, i) => {
    if (i % 2 === 0 || r() < 0.4) {
      const client = CLIENTS[Math.floor(r() * CLIENTS.length)]
      const project = `${client} 官网`
      const price = [1800, 2400, 3200, 4500][Math.floor(r() * 4)] * 100
      const half = price / 2
      push({ id: `demo:dep:${m}`, category: 'project', kind: 'deposit', occurredAt: at(m, 3 + Math.floor(r() * 10)), party: client, project, description: '建站定金 50%', gross: half, tax: 0, fee: stripeFee(half), net: half - stripeFee(half), ref: `DEMO-${m}-1` })
      const fm = addMonths(m, 1 + Math.floor(r() * 2))
      if (fm <= thisMonth && !(fm === thisMonth && now.getDate() < 15)) {
        push({ id: `demo:fin:${m}`, category: 'project', kind: 'final', occurredAt: at(fm, 15 + Math.floor(r() * 10)), party: client, project, description: '建站尾款 50%', gross: half, tax: 0, fee: stripeFee(half), net: half - stripeFee(half), ref: `DEMO-${m}-2` })
      }
      if (r() < 0.5) {
        const add = [300, 450, 600][Math.floor(r() * 3)] * 100
        const tax = Math.round(add * 0.06) // Maryland 6% on a taxable add-on
        const fee = stripeFee(add + tax)
        push({ id: `demo:add:${m}`, category: 'project', kind: 'addon', occurredAt: at(m, 20), party: client, project, description: '加购：多语言页面', gross: add, tax, fee, net: add - fee, ref: `DEMO-${m}-3` })
      }
    }
  })

  // Monthly care: clients sign up over time; one cancels.
  const subs = CLIENTS.slice(0, 6).map((c, i) => {
    const growth = i % 3 === 1
    const start = months[Math.min(months.length - 1, i * 2)]
    const ended = i === 2 ? addMonths(start, 5) : null
    return { id: `demo:sub:${i}`, customer: c, plan: growth ? 'Growth Care' : 'Basic Care', mrr: growth ? 7500 : 3500, start, ended }
  })
  for (const s of subs) {
    for (const m of months) {
      if (m < s.start || (s.ended && m >= s.ended)) continue
      push({ id: `demo:care:${s.id}:${m}`, category: 'care', kind: 'subscription', occurredAt: at(m, 1), party: s.customer, project: s.plan, description: `${s.plan} 月费`, gross: s.mrr, tax: 0, fee: stripeFee(s.mrr), net: s.mrr - stripeFee(s.mrr), ref: null })
    }
  }

  // One refund on an add-on.
  const refunded = entries.find((e) => e.kind === 'addon')
  if (refunded) push({ ...refunded, id: `demo:refund:1`, kind: 'refund', occurredAt: new Date(refunded.occurredAt.getTime() + 4 * DAY), gross: -refunded.gross, tax: -refunded.tax, fee: 0, net: -(refunded.gross), description: '退款：客户取消加购' })

  // Kero Lock (App Store via RevenueCat), growing.
  const appMonths: any[] = []
  months.forEach((m, i) => {
    const rev = Math.round((40 + i * 18 + r() * 25) * 100)
    const net = Math.round(rev * 0.94)
    const proceeds = Math.round(net * 0.85) // Small Business Program: 15%
    entries.push({ id: `demo:app:${m}`, mode, source: 'revenuecat', category: 'app', kind: 'app_month', occurredAt: monthStart(m), party: 'Kero Lock', project: null, description: `${m} App Store / Google Play 订阅`, currency: 'usd', gross: net, tax: rev - net, fee: net - proceeds, net: proceeds, ref: null, paymentKey: null })
    appMonths.push({ id: `demo:demo:${m}`, mode, app: 'Kero Lock', project: 'demo', month: m, revenue: rev, netOfTaxes: net, proceeds, final: m < thisMonth, mrr: Math.round(rev * 1.05), actives: 20 + i * 6, trials: 4 + (i % 5), trialConversion: 0.32 + r() * 0.1, refunds: i % 4 === 0 ? 1 : 0, refundRate: i % 4 === 0 ? 0.02 : 0 })
  })

  const open = [
    { id: 'demo:inv:1', mode, number: 'DEMO-0042', customer: 'Old Line Coffee', project: 'Old Line Coffee 官网', amountDue: 160000, tax: 0, createdAt: new Date(now.getTime() - 9 * DAY), dueAt: new Date(now.getTime() + 5 * DAY), url: null },
    { id: 'demo:inv:2', mode, number: 'DEMO-0043', customer: 'Harbor Dental', project: '加购：预约系统', amountDue: 47700, tax: 2700, createdAt: new Date(now.getTime() - 20 * DAY), dueAt: new Date(now.getTime() - 2 * DAY), url: null },
  ]

  await db.$transaction([
    db.revenueEntry.deleteMany({ where: { mode } }),
    db.revenueEntry.createMany({ data: entries }),
    db.revenueAppMonth.deleteMany({ where: { mode } }),
    db.revenueAppMonth.createMany({ data: appMonths }),
    db.revenueOpenInvoice.deleteMany({ where: { mode } }),
    db.revenueOpenInvoice.createMany({ data: open }),
    db.revenueSubscription.deleteMany({ where: { mode } }),
    db.revenueSubscription.createMany({
      data: subs.map((s) => ({ id: s.id, mode, customer: s.customer, plan: s.plan, mrr: s.mrr, status: s.ended ? 'canceled' : 'active', startedAt: monthStart(s.start), endedAt: s.ended ? monthStart(s.ended) : null })),
    }),
    db.revenueSync.upsert({ where: { id: 'demo' }, create: { id: 'demo', mode, lastRunAt: now, lastOkAt: now }, update: { lastRunAt: now, lastOkAt: now, lastError: null } }),
  ])
}
