/**
 * RevenueCat → one row per app per month. Read-only: GET requests to the v2 Charts & Metrics
 * API with a project's v2 secret key (permissions: charts_metrics:overview:read and
 * charts_metrics:charts:read; nothing else).
 *
 * RevenueCat does not list single transactions here, and App Store / Google Play pay out
 * monthly anyway, so an app's income is one row per month:
 *   revenue              what customers paid (store-collected VAT / sales tax included)
 *   revenue_net_of_taxes the same without those taxes (Apple / Google file them, not you)
 *   proceeds             after the store's commission: what reaches you
 *
 * Rate limit: 25 requests a minute per project, so a run asks for at most MAX_CALLS and
 * closed months are kept (final=true) and never fetched again.
 */

import type { RcApp } from './config'

const API = 'https://api.revenuecat.com/v2'
const MAX_CALLS = 18

export type AppMonth = {
  month: string
  revenue: number
  netOfTaxes: number
  proceeds: number
}

export type AppSnapshot = {
  mrr: number | null
  actives: number | null
  trials: number | null
  trialConversion: number | null
  refunds: number | null
  refundRate: number | null
}

class Budget {
  calls = 0
  take() {
    if (this.calls >= MAX_CALLS) throw new BudgetSpent()
    this.calls++
  }
}
class BudgetSpent extends Error {}

async function get(app: RcApp, budget: Budget, path: string, params: Record<string, string> = {}): Promise<any> {
  budget.take()
  const q = new URLSearchParams(params)
  const res = await fetch(`${API}/projects/${encodeURIComponent(app.project)}${path}${q.size ? `?${q}` : ''}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${app.key}`, accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
  if (res.status === 401 || res.status === 403) throw new Error(`${app.name}：RevenueCat 密钥无效或缺少读取权限`)
  if (res.status === 429) throw new BudgetSpent()
  if (!res.ok) throw new Error(`${app.name}：RevenueCat ${path} 回了 HTTP ${res.status}`)
  return res.json()
}

const cents = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) : 0)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

async function revenue(app: RcApp, budget: Budget, start: string, end: string, type: string): Promise<number> {
  const r = await get(app, budget, '/metrics/revenue', { start_date: start, end_date: end, revenue_type: type, currency: 'USD' })
  return cents(r?.value)
}

/** Revenue of each month asked for (oldest first); stops quietly when the run's budget is spent. */
export async function appMonths(app: RcApp, months: { month: string; start: string; end: string }[]): Promise<AppMonth[]> {
  const budget = new Budget()
  const out: AppMonth[] = []
  try {
    for (const m of months) {
      if (budget.calls + 3 > MAX_CALLS) break
      const [rev, net, proceeds] = [
        await revenue(app, budget, m.start, m.end, 'revenue'),
        await revenue(app, budget, m.start, m.end, 'revenue_net_of_taxes'),
        await revenue(app, budget, m.start, m.end, 'proceeds'),
      ]
      out.push({ month: m.month, revenue: rev, netOfTaxes: net, proceeds })
    }
  } catch (e) {
    if (!(e instanceof BudgetSpent)) throw e
  }
  return out
}

/** The latest value of a chart for the current month, whatever row shape it comes in. */
function lastValue(chart: any, pick: (nums: number[]) => number | null): number | null {
  const rows: any[] = Array.isArray(chart?.values) ? chart.values : []
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]
    if (Array.isArray(r)) {
      // [timestamp, value, value…] (values may be nested per segment)
      const nums = r.slice(1).flat(2).filter((x: unknown): x is number => typeof x === 'number' && Number.isFinite(x))
      const v = pick(nums)
      if (v !== null) return v
    } else if (r && typeof r === 'object' && typeof r.value === 'number') {
      return r.value
    }
  }
  const s = chart?.summary
  if (s && typeof s === 'object') {
    for (const v of Object.values(s)) {
      if (typeof v === 'number') return v
      if (v && typeof v === 'object') for (const w of Object.values(v as object)) if (typeof w === 'number') return w
    }
  }
  return null
}

const asRate = (v: number | null) => (v === null ? null : v > 1 ? v / 100 : v)

/** MRR, active subscriptions and trials now; trial conversion and refunds this month. */
export async function appSnapshot(app: RcApp, monthStartDay: string, today: string): Promise<AppSnapshot> {
  const budget = new Budget()
  const snap: AppSnapshot = { mrr: null, actives: null, trials: null, trialConversion: null, refunds: null, refundRate: null }
  const ov = await get(app, budget, '/metrics/overview', { currency: 'USD' })
  for (const m of Array.isArray(ov?.metrics) ? ov.metrics : []) {
    const id = String(m?.id ?? '')
    if (id === 'mrr') snap.mrr = cents(m.value)
    else if (id === 'active_subscriptions') snap.actives = num(m.value)
    else if (id === 'active_trials') snap.trials = num(m.value)
  }
  // Charts: best effort. A chart this project lacks simply stays empty on the page.
  const chart = (name: string) =>
    get(app, budget, `/charts/${name}`, { start_date: monthStartDay, end_date: today, resolution: '2', realtime: 'false' }).catch(() => null)
  const conv = await chart('trial_conversion')
  snap.trialConversion = asRate(lastValue(conv, (n) => (n.length ? n[n.length - 1] : null)))
  const ref = await chart('refund_rate')
  // refund_rate rows: [date, transactions, refunds, rate]
  const refRow = lastValue(ref, (n) => (n.length >= 2 ? n[1] : null))
  snap.refunds = refRow === null ? null : Math.round(refRow)
  snap.refundRate = asRate(lastValue(ref, (n) => (n.length ? n[n.length - 1] : null)))
  return snap
}
