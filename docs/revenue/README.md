# 收入看板 (`/revenue`)

One page for every line of business: website projects and monthly care (Stripe) and app
subscriptions (RevenueCat). Open it from the chart button in the office dock.

## What it shows

- **Top**: total revenue, net received, MRR (monthly care + apps), fees, and Maryland sales tax,
  each compared with the previous month / quarter / year.
- **Trend**: revenue per month, stacked by 建站项目 / 月费维护 / App 收入.
- **建站项目**: one-time income by client and project, with 定金 / 尾款 / 加购 tags.
- **月费维护**: MRR, active subscriptions, new and churned, and the list of subscriptions.
- **App 收入**: per app: MRR, active subscriptions, trials, trial conversion, refunds.
- **最近到账**: date, source, client/app, 总额, 销售税, 手续费, 到手净额.
- **待收款**: Stripe invoices that are sent and not paid yet.
- **导出 CSV**: every entry of the selected month / quarter / year, with a totals row, for taxes.

Money rules: **总额** never includes sales tax; **销售税** has its own column and is never counted
as income; **手续费** is its own column; **到手净额 = 总额 − 手续费**. Stripe fees come from
Stripe's own balance transactions, so they match the payouts to the cent.

## Keys (server environment variables only)

| Variable | What |
|---|---|
| `STRIPE_READ_KEY` | A Stripe **restricted** key, `rk_test_…` first. Full `sk_` keys are refused. |
| `REVENUE_ALLOW_LIVE` | `1` to accept an `rk_live_` key, once the test data looks right. |
| `REVENUECAT_APPS` | `Kero Lock:proj1a2b3c4d:sk_…` — one entry per app, `;` between apps. |
| `REVENUE_TZ` | Time zone for months (default `America/New_York`). |
| `REVENUE_SINCE` | First month to import, `YYYY-MM` (default January of last year). |
| `REVENUE_DEMO` | `1` shows made-up numbers without any key. |
| `REVENUE_CRON_SECRET` | ≥ 32 chars; also set on the `mail-relay` Worker for the hourly sync. |

**Stripe restricted key** (Developers → API keys → Create restricted key), everything *None*
except **Read** on: Balance, Charges (and Refunds), PaymentIntents, Invoices, Subscriptions,
Customers, Products/Prices. Create it in test mode first.

**RevenueCat** (Project settings → API keys → New secret API key, **v2**): only
`charts_metrics:overview:read` and `charts_metrics:charts:read`. RevenueCat's charts don't
include sandbox purchases, so with no real sales yet the app section stays at $0 — use
`REVENUE_DEMO=1` to see it filled.

Adding KeroCam later: append `; KeroCam:<project id>:<key>` to `REVENUECAT_APPS`.

## How invoices are sorted

- Paid invoice that belongs to a subscription → 月费维护.
- Any other invoice or payment → 建站项目. The kind is read from invoice metadata
  `kind = deposit | final | addon` (most reliable), else from words like 定金 / 尾款 / 加购
  (deposit / final / add-on) in the invoice description or first line.
- Project name: invoice metadata `project`, else the invoice description, else the first line.
- Sales tax: the invoice's tax amounts (Stripe Tax or manual tax rates). A partial payment
  carries its share of the tax; refunds take their share back.
- Stripe's own Billing / Invoicing / Tax fees show as 平台费 (cost only, no income).

## Sync

- **Hourly**: the `mail-relay` Worker's cron posts a signed request to `/api/revenue/cron`
  (needs `REVENUE_CRON_SECRET` on both sides; `HIVE_URL` comes from the `KERO_OFFICE_URL`
  repository secret at deploy).
- **When the page opens** and the data is over an hour old, a sync runs right after.
- **刷新** syncs now.

Only GET requests ever go to Stripe and RevenueCat. Data is copied into the `Revenue*` tables,
tagged `test` / `live` / `demo`; the page only shows the mode of the key in use, so test numbers
never mix with real ones. Switching from the test key to the live key starts a fresh import.
