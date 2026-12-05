/**
 * 收入看板 settings, all from server environment variables (never sent to the browser).
 *
 *   STRIPE_READ_KEY      a Stripe *restricted* key (rk_test_… / rk_live_…) with read-only access.
 *                        A full secret key (sk_…) is refused: this page must never be able to
 *                        charge, refund or change anything.
 *   REVENUE_ALLOW_LIVE   "1" to accept a live key (rk_live_…). Until then only test keys work,
 *                        so live money only appears after you have checked the page on test data.
 *   REVENUECAT_APPS      one entry per app, separated by ";":  <name>:<project id>:<v2 secret key>
 *                        e.g. "Kero Lock:proj1ab2c3d4:sk_xxx; KeroCam:proj9z8y7x6w:sk_yyy"
 *                        The v2 key needs only charts_metrics:*:read permissions.
 *   REVENUE_TZ           time zone months are counted in (default America/New_York)
 *   REVENUE_SINCE        first month to import, YYYY-MM (default: January of last year)
 *   REVENUE_DEMO         "1": no keys needed, the page shows made-up numbers (mode "demo")
 *   REVENUE_CRON_SECRET  ≥ 32 chars; the hourly trigger (workers/mail-relay) signs with it
 */

export type Mode = 'test' | 'live' | 'demo'

export const REVENUE_TZ = (process.env.REVENUE_TZ ?? 'America/New_York').trim() || 'America/New_York'

export const demoOn = () => process.env.REVENUE_DEMO?.trim() === '1'

export type StripeConfig = { ok: true; key: string; mode: 'test' | 'live' } | { ok: false; error: string | null }

export function stripeConfig(): StripeConfig {
  const key = (process.env.STRIPE_READ_KEY ?? '').trim()
  if (!key) return { ok: false, error: null }
  if (/^sk_/.test(key)) return { ok: false, error: 'STRIPE_READ_KEY 是完整密钥（sk_），请换成只读的受限密钥（rk_）' }
  const m = key.match(/^rk_(test|live)_[A-Za-z0-9]+$/)
  if (!m) return { ok: false, error: 'STRIPE_READ_KEY 格式不对，应以 rk_test_ 或 rk_live_ 开头' }
  const mode = m[1] as 'test' | 'live'
  if (mode === 'live' && process.env.REVENUE_ALLOW_LIVE?.trim() !== '1') {
    return { ok: false, error: '这是正式密钥；确认测试数据没问题后，把 REVENUE_ALLOW_LIVE 设成 1 才会启用' }
  }
  return { ok: true, key, mode }
}

export type RcApp = { name: string; project: string; key: string }

export function revenueCatApps(): RcApp[] {
  const raw = (process.env.REVENUECAT_APPS ?? '').trim()
  if (!raw) return []
  const out: RcApp[] = []
  for (const part of raw.split(';')) {
    const bits = part.split(':').map((s) => s.trim())
    if (bits.length !== 3) continue
    const [name, project, key] = bits
    if (!name || !/^[A-Za-z0-9_-]{3,64}$/.test(project) || !/^sk_[A-Za-z0-9_-]{8,}$/.test(key)) continue
    out.push({ name: name.slice(0, 40), project, key })
  }
  return out
}

/**
 * Which data the page shows. Demo wins when switched on; otherwise the Stripe key decides
 * (test or live). RevenueCat has no test mode of its own — sandbox purchases never reach its
 * charts — so its rows are stored under the Stripe key's mode.
 */
export function currentMode(): Mode | null {
  if (demoOn()) return 'demo'
  const s = stripeConfig()
  if (s.ok) return s.mode
  if (revenueCatApps().length) return process.env.REVENUE_ALLOW_LIVE?.trim() === '1' ? 'live' : 'test'
  return null
}

/** First month to import, as YYYY-MM. */
export function sinceMonth(): string {
  const v = (process.env.REVENUE_SINCE ?? '').trim()
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return v
  return `${new Date().getUTCFullYear() - 1}-01`
}
