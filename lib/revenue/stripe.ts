/**
 * Stripe → revenue rows. Read-only: only GET requests, with a restricted key (lib/revenue/config.ts).
 *
 * The API version is pinned so the fields below keep their meaning whatever the account's
 * default is. Since 2025-03-31.basil a payment no longer points at its invoice; the
 * InvoicePayment list (payment[payment_intent]=…) makes that link.
 *
 * What becomes what:
 *  - every balance transaction of type charge/payment → one entry; its fee and net come from
 *    Stripe's own balance transaction, so they match the payout exactly
 *  - paid through an invoice that belongs to a subscription → category "care" (monthly care);
 *    any other invoice or payment → "project" (website projects: deposit, final, add-on)
 *  - refunds and lost disputes → negative entries in the category of the original payment
 *  - Stripe's own billing / tax fees (type stripe_fee, tax_fee) → category "fee", fee only
 *  - sales tax on the invoice is taken out of the amount: `gross` and `net` never include it
 */

const API = 'https://api.stripe.com/v1'
const VERSION = '2025-03-31.basil'

export type StripeEntry = {
  id: string
  category: 'project' | 'care' | 'fee'
  kind: string
  occurredAt: Date
  party: string
  project: string | null
  description: string | null
  currency: string
  gross: number
  tax: number
  fee: number
  net: number
  ref: string | null
  paymentKey: string | null
}

export type StripeOpenInvoice = {
  id: string
  number: string | null
  customer: string
  project: string | null
  currency: string
  amountDue: number
  tax: number
  createdAt: Date
  dueAt: Date | null
  url: string | null
}

export type StripeSub = {
  id: string
  customer: string
  plan: string
  mrr: number
  currency: string
  status: string
  startedAt: Date
  endedAt: Date | null
}

async function get(key: string, path: string, params: Record<string, string | string[]>): Promise<any> {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) for (const one of Array.isArray(v) ? v : [v]) q.append(k, one)
  const res = await fetch(`${API}${path}?${q}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${key}`, 'stripe-version': VERSION },
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
  if (res.status === 401) throw new Error('Stripe 密钥无效或已被删除')
  if (res.status === 403) throw new Error(`Stripe 密钥缺少读取权限（${path}）`)
  if (!res.ok) throw new Error(`Stripe ${path} 回了 HTTP ${res.status}`)
  return res.json()
}

/** Every page of a list endpoint (bounded, so a mistake can't loop forever). */
async function list(key: string, path: string, params: Record<string, string | string[]>, maxPages = 50): Promise<any[]> {
  const out: any[] = []
  let after: string | null = null
  for (let i = 0; i < maxPages; i++) {
    const page: any = await get(key, path, { ...params, limit: '100', ...(after ? { starting_after: after } : {}) })
    const data: any[] = Array.isArray(page?.data) ? page.data : []
    out.push(...data)
    if (!page?.has_more || data.length === 0) break
    after = data[data.length - 1].id
  }
  return out
}

const str = (v: unknown, max = 120): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const int = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0)

/** Website-project payment kind, from invoice metadata (kind=deposit|final|addon) or the wording. */
export function projectKind(meta: Record<string, unknown> | null | undefined, ...texts: (string | null | undefined)[]): string {
  const k = String(meta?.kind ?? meta?.type ?? '').toLowerCase()
  if (['deposit', 'final', 'addon'].includes(k)) return k
  const t = texts.filter(Boolean).join(' ').toLowerCase()
  if (/定金|订金|首付|deposit|down ?payment/.test(t)) return 'deposit'
  if (/尾款|余款|final|balance due|remaining balance/.test(t)) return 'final'
  if (/加购|加项|追加|add[- ]?on|upsell|extra/.test(t)) return 'addon'
  return 'payment'
}

function invoiceTax(inv: any): number {
  if (Array.isArray(inv?.total_taxes)) return inv.total_taxes.reduce((s: number, t: any) => s + int(t?.amount), 0)
  return int(inv?.tax) // older shapes
}

function invoiceProject(inv: any): string | null {
  return str(inv?.metadata?.project) ?? str(inv?.description) ?? str(inv?.lines?.data?.[0]?.description)
}

const invoiceIsCare = (inv: any): boolean =>
  Boolean(inv?.parent?.subscription_details?.subscription ?? inv?.subscription) || inv?.billing_reason?.startsWith?.('subscription')

type InvoiceInfo = { inv: any; amountPaid: number } | null

/** The invoice a payment intent paid (null: a payment outside invoicing). */
async function invoiceFor(key: string, paymentIntent: string): Promise<InvoiceInfo> {
  const r = await get(key, '/invoice_payments', {
    'payment[type]': 'payment_intent',
    'payment[payment_intent]': paymentIntent,
    'expand[]': 'data.invoice',
    limit: '1',
  })
  const p = r?.data?.[0]
  if (!p || typeof p.invoice !== 'object') return null
  return { inv: p.invoice, amountPaid: int(p.amount_paid) }
}

/** Category/kind/party of a charge, from its invoice when there is one. */
async function describeCharge(key: string, ch: any, amount: number, cache: Map<string, InvoiceInfo>) {
  const pi = typeof ch?.payment_intent === 'string' ? ch.payment_intent : null
  let info: InvoiceInfo = null
  if (pi) {
    if (!cache.has(pi)) cache.set(pi, await invoiceFor(key, pi))
    info = cache.get(pi) ?? null
  }
  const inv = info?.inv
  const party =
    str(inv?.customer_name) ?? str(ch?.billing_details?.name) ?? str(inv?.customer_email) ?? str(ch?.billing_details?.email) ?? '（未填客户名）'
  if (inv) {
    const care = invoiceIsCare(inv)
    const total = int(inv.total)
    const share = total > 0 ? Math.min(1, amount / total) : 1
    return {
      category: care ? ('care' as const) : ('project' as const),
      kind: care ? 'subscription' : projectKind(inv.metadata, inv.description, inv.lines?.data?.[0]?.description),
      party,
      project: care ? str(inv.lines?.data?.[0]?.description) : invoiceProject(inv),
      description: str(inv.lines?.data?.map((l: any) => l?.description).filter(Boolean).join(' · '), 200),
      taxShare: Math.round(invoiceTax(inv) * share),
      ref: str(inv.number) ?? str(inv.id),
      paymentKey: pi,
    }
  }
  const metaCat = String(ch?.metadata?.category ?? '').toLowerCase()
  return {
    category: metaCat === 'care' ? ('care' as const) : ('project' as const),
    kind: metaCat === 'care' ? 'subscription' : projectKind(ch?.metadata, ch?.description),
    party,
    project: str(ch?.metadata?.project) ?? str(ch?.description),
    description: str(ch?.description, 200),
    taxShare: int(ch?.metadata?.tax_cents), // only if you note tax on a non-invoice payment yourself
    ref: str(ch?.id),
    paymentKey: pi ?? str(ch?.id),
  }
}

/**
 * Balance transactions created at or after `since` (unix seconds) → entries.
 * `lookup` finds the stored entry of an earlier payment, for refunds of payments synced before.
 */
export async function stripeEntries(
  key: string,
  since: number,
  lookup: (paymentKey: string) => Promise<{ category: string; party: string; project: string | null; gross: number; tax: number } | null>,
): Promise<{ entries: StripeEntry[]; newest: number }> {
  const txns = await list(key, '/balance_transactions', { 'created[gte]': String(since), 'expand[]': 'data.source' }, 100)
  const cache = new Map<string, InvoiceInfo>()
  const entries: StripeEntry[] = []
  const charges = new Map<string, StripeEntry>()
  let newest = since

  // Oldest first, so a refund in the same batch finds its payment.
  txns.sort((a, b) => int(a.created) - int(b.created))
  for (const t of txns) {
    newest = Math.max(newest, int(t.created))
    const type = String(t.type)
    const at = new Date(int(t.created) * 1000)
    const currency = String(t.currency ?? 'usd')
    const src = t.source && typeof t.source === 'object' ? t.source : null

    if (type === 'charge' || type === 'payment') {
      if (!src) continue
      const amount = int(t.amount)
      const d = await describeCharge(key, src, amount, cache)
      const tax = Math.min(Math.max(0, d.taxShare), amount)
      const fee = int(t.fee)
      const e: StripeEntry = {
        id: `stripe:${t.id}`,
        category: d.category,
        kind: d.kind,
        occurredAt: at,
        party: d.party,
        project: d.project,
        description: d.description,
        currency,
        gross: amount - tax,
        tax,
        fee,
        net: int(t.net) - tax,
        ref: d.ref,
        paymentKey: d.paymentKey,
      }
      entries.push(e)
      if (d.paymentKey) charges.set(d.paymentKey, e)
      if (src.id) charges.set(String(src.id), e)
      continue
    }

    if (type === 'refund' || type === 'payment_refund' || type === 'adjustment') {
      // adjustment = a dispute (chargeback) taking money back, or returning it after a won dispute
      const pk = str(src?.payment_intent) ?? str(src?.charge)
      const orig = (pk && charges.get(pk)) || (pk ? await lookup(pk) : null)
      const amount = int(t.amount) // negative when money leaves
      const origTotal = orig ? orig.gross + orig.tax : 0
      const tax = orig && origTotal > 0 ? Math.round((orig.tax * amount) / origTotal) || 0 : 0
      const fee = int(t.fee)
      entries.push({
        id: `stripe:${t.id}`,
        category: (orig?.category as StripeEntry['category']) ?? 'project',
        kind: type === 'adjustment' ? 'dispute' : 'refund',
        occurredAt: at,
        party: orig?.party ?? '（退款）',
        project: orig?.project ?? null,
        description: str(t.description, 200),
        currency,
        gross: amount - tax,
        tax,
        fee,
        net: int(t.net) - tax,
        ref: str(src?.id) ?? str(t.id),
        paymentKey: pk,
      })
      continue
    }

    if (type === 'stripe_fee' || type === 'tax_fee' || type === 'application_fee') {
      // Stripe's own charges (Billing, Invoicing, Tax): no income, only a cost
      entries.push({
        id: `stripe:${t.id}`,
        category: 'fee',
        kind: 'platform_fee',
        occurredAt: at,
        party: 'Stripe',
        project: null,
        description: str(t.description, 200) ?? 'Stripe 服务费',
        currency,
        gross: 0,
        tax: 0,
        fee: -int(t.net),
        net: int(t.net),
        ref: str(t.id),
        paymentKey: null,
      })
    }
    // payouts, transfers, reserves: moving your own money, not income
  }
  return { entries, newest }
}

export async function stripeOpenInvoices(key: string): Promise<StripeOpenInvoice[]> {
  const rows = await list(key, '/invoices', { status: 'open' }, 10)
  return rows.map((inv) => ({
    id: String(inv.id),
    number: str(inv.number),
    customer: str(inv.customer_name) ?? str(inv.customer_email) ?? '（未填客户名）',
    project: invoiceIsCare(inv) ? '月费维护' : invoiceProject(inv),
    currency: String(inv.currency ?? 'usd'),
    amountDue: int(inv.amount_remaining ?? inv.amount_due),
    tax: invoiceTax(inv),
    createdAt: new Date(int(inv.created) * 1000),
    dueAt: inv.due_date ? new Date(int(inv.due_date) * 1000) : null,
    url: typeof inv.hosted_invoice_url === 'string' && inv.hosted_invoice_url.startsWith('https://') ? inv.hosted_invoice_url : null,
  }))
}

/** Monthly amount of one subscription item, in cents. */
function monthly(item: any): number {
  const price = item?.price ?? item?.plan
  const unit = int(price?.unit_amount ?? price?.amount)
  const qty = Math.max(1, int(item?.quantity) || 1)
  const rec = price?.recurring ?? price
  const every = Math.max(1, int(rec?.interval_count) || 1)
  const per: Record<string, number> = { month: 1, year: 1 / 12, week: 52 / 12, day: 365 / 12 }
  return Math.round(((unit * qty) / every) * (per[String(rec?.interval)] ?? 1))
}

const dollars = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`

export async function stripeSubscriptions(key: string): Promise<StripeSub[]> {
  const rows = await list(key, '/subscriptions', { status: 'all', 'expand[]': 'data.customer' }, 20)
  const out: StripeSub[] = []
  for (const s of rows) {
    const status = String(s.status)
    if (status === 'incomplete' || status === 'incomplete_expired') continue // never started
    const items: any[] = s.items?.data ?? []
    const amount = items.reduce((sum, it) => sum + monthly(it), 0)
    const nick = items.map((it) => str(it?.price?.nickname) ?? str(it?.price?.lookup_key)).filter(Boolean).join(' + ')
    const cust = s.customer && typeof s.customer === 'object' ? s.customer : null
    out.push({
      id: String(s.id),
      customer: str(cust?.name) ?? str(cust?.email) ?? '（未填客户名）',
      plan: nick || `${dollars(amount)}/月`,
      mrr: status === 'trialing' ? 0 : amount,
      currency: String(s.currency ?? 'usd'),
      status,
      startedAt: new Date(int(s.start_date ?? s.created) * 1000),
      endedAt: s.ended_at ? new Date(int(s.ended_at) * 1000) : null,
    })
  }
  return out
}
