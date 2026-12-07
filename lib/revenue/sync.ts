import { logActivity } from '@/lib/live/activity'
import { db } from '@/lib/db'
import { currentMode, revenueCatApps, sinceMonth, stripeConfig, type Mode } from './config'
import { appMonths, appSnapshot } from './revenuecat'
import { stripeEntries, stripeOpenInvoices, stripeSubscriptions } from './stripe'
import { addMonths, dayOf, lastDay, monthOf, monthStart, monthsBetween } from './time'
import { seedDemo } from './demo'

/**
 * Copies Stripe and RevenueCat into the Revenue* tables. Runs hourly (workers/mail-relay's cron
 * → /api/revenue/cron), when the page is opened and the data is over an hour old, and from the
 * page's refresh button. One run at a time per source; a run that dies frees the lock after
 * LOCK_MS.
 */

const LOCK_MS = 5 * 60_000
export const STALE_MS = 60 * 60_000
// Stripe may finish a fee a little after the payment: look back this far on every run.
const OVERLAP_S = 3 * 86_400

export type SyncResult = { source: string; ok: boolean; error?: string; skipped?: boolean }

async function lock(id: string, mode: Mode): Promise<boolean> {
  const now = new Date()
  await db.revenueSync.upsert({ where: { id }, create: { id }, update: {} })
  const r = await db.revenueSync.updateMany({
    where: { id, OR: [{ runningAt: null }, { runningAt: { lt: new Date(now.getTime() - LOCK_MS) } }] },
    data: { runningAt: now, mode },
  })
  return r.count === 1
}

async function unlock(id: string, error: string | null) {
  const now = new Date()
  await db.revenueSync.update({
    where: { id },
    data: { runningAt: null, lastRunAt: now, lastError: error, ...(error ? {} : { lastOkAt: now }) },
  })
}

const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 300)

async function syncStripe(): Promise<SyncResult> {
  const cfg = stripeConfig()
  if (!cfg.ok) return { source: 'stripe', ok: !cfg.error, error: cfg.error ?? undefined, skipped: true }
  const mode = cfg.mode
  if (!(await lock('stripe', mode))) return { source: 'stripe', ok: true, skipped: true }
  try {
    const state = await db.revenueSync.findUnique({ where: { id: 'stripe' } })
    // A different mode than last time (test → live): start over from REVENUE_SINCE.
    const fresh = !state?.cursor || state.mode !== mode
    const since = fresh ? Math.floor(monthStart(sinceMonth()).getTime() / 1000) : Math.max(0, state!.cursor! - OVERLAP_S)

    const { entries, newest } = await stripeEntries(cfg.key, since, async (pk) =>
      db.revenueEntry.findFirst({
        where: { mode, paymentKey: pk, kind: { notIn: ['refund', 'dispute'] } },
        select: { category: true, party: true, project: true, gross: true, tax: true },
      }),
    )
    for (const e of entries) {
      const data = { ...e, mode, source: 'stripe' }
      await db.revenueEntry.upsert({ where: { id: e.id }, create: data, update: data })
    }

    const [open, subs] = [await stripeOpenInvoices(cfg.key), await stripeSubscriptions(cfg.key)]
    await db.$transaction([
      db.revenueOpenInvoice.deleteMany({ where: { mode } }),
      db.revenueOpenInvoice.createMany({ data: open.map((o) => ({ ...o, mode })) }),
      db.revenueSubscription.deleteMany({ where: { mode } }),
      db.revenueSubscription.createMany({ data: subs.map((s) => ({ ...s, mode })) }),
    ])
    await db.revenueSync.update({ where: { id: 'stripe' }, data: { cursor: newest } })
    await unlock('stripe', null)
    return { source: 'stripe', ok: true }
  } catch (e) {
    await unlock('stripe', errText(e))
    return { source: 'stripe', ok: false, error: errText(e) }
  }
}

async function syncRevenueCat(mode: Mode): Promise<SyncResult> {
  const apps = revenueCatApps()
  if (!apps.length) return { source: 'revenuecat', ok: true, skipped: true }
  if (!(await lock('revenuecat', mode))) return { source: 'revenuecat', ok: true, skipped: true }
  const errors: string[] = []
  const now = new Date()
  const thisMonth = monthOf(now)
  const today = dayOf(now)
  for (const app of apps) {
    try {
      const done = await db.revenueAppMonth.findMany({
        where: { mode, project: app.project, final: true },
        select: { month: true },
      })
      const have = new Set(done.map((d) => d.month))
      // Newest first, so the current month is always fresh even while old months backfill.
      const todo = monthsBetween(sinceMonth(), thisMonth)
        .filter((m) => !have.has(m))
        .reverse()
        .map((m) => ({ month: m, start: `${m}-01`, end: m === thisMonth ? today : lastDay(m) }))
      const rows = await appMonths(app, todo)
      for (const r of rows) {
        // A month is settled once it has been over for a week (late renewals and refunds land).
        const final = r.month < thisMonth && now.getTime() - monthStart(addMonths(r.month, 1)).getTime() > 7 * 86_400_000
        const id = `${mode}:${app.project}:${r.month}`
        const data = { mode, app: app.name, project: app.project, month: r.month, revenue: r.revenue, netOfTaxes: r.netOfTaxes, proceeds: r.proceeds, final }
        await db.revenueAppMonth.upsert({ where: { id }, create: { id, ...data }, update: data })
        await db.revenueEntry.upsert({
          where: { id: `rc:${id}` },
          create: appEntry(`rc:${id}`, mode, app.name, r),
          update: appEntry(`rc:${id}`, mode, app.name, r),
        })
      }
      const snap = await appSnapshot(app, `${thisMonth}-01`, today)
      const id = `${mode}:${app.project}:${thisMonth}`
      await db.revenueAppMonth.updateMany({ where: { id }, data: snap })
    } catch (e) {
      errors.push(errText(e))
    }
  }
  const error = errors.length ? errors.join('；') : null
  await unlock('revenuecat', error)
  return { source: 'revenuecat', ok: !error, error: error ?? undefined }
}

/** An app's month as a ledger entry, dated the 1st of that month. */
function appEntry(id: string, mode: Mode, app: string, r: { month: string; revenue: number; netOfTaxes: number; proceeds: number }) {
  return {
    id,
    mode,
    source: 'revenuecat',
    category: 'app',
    kind: 'app_month',
    occurredAt: monthStart(r.month),
    party: app,
    project: null,
    description: `${r.month} App Store / Google Play 订阅`,
    currency: 'usd',
    gross: r.netOfTaxes,
    tax: r.revenue - r.netOfTaxes,
    fee: r.netOfTaxes - r.proceeds,
    net: r.proceeds,
    ref: null,
    paymentKey: null,
  }
}

export async function syncAll(): Promise<SyncResult[]> {
  const mode = currentMode()
  if (!mode) return []
  if (mode === 'demo') {
    await seedDemo()
    return [{ source: 'demo', ok: true }]
  }
  const out = [await syncStripe(), await syncRevenueCat(mode)]
  const ran = out.filter((r) => !r.skipped)
  const failed = ran.filter((r) => !r.ok)
  if (failed.length) await logActivity('money', 'error', `收入同步出错：${failed.map((r) => r.source).join('、')}`)
  else if (ran.length) await logActivity('money', 'done', `同步了收入（${ran.map((r) => (r.source === 'stripe' ? 'Stripe' : 'RevenueCat')).join('、')}）`)
  return out
}

/** Run a sync when the newest successful one is older than STALE_MS (or never happened). */
export async function syncIfStale(): Promise<boolean> {
  const mode = currentMode()
  if (!mode) return false
  const rows = await db.revenueSync.findMany()
  const newest = Math.max(0, ...rows.map((r) => (r.mode === mode || mode === 'demo' ? r.lastRunAt?.getTime() ?? 0 : 0)))
  if (Date.now() - newest < STALE_MS) return false
  await syncAll()
  return true
}
