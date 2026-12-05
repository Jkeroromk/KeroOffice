'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Report } from '@/lib/revenue/report'

// 收入看板: every line of business in one place (docs/revenue/README.md).
// Data comes from /api/revenue (stored copies of Stripe and RevenueCat); nothing here
// ever sees a key. Amounts are cents. 总额 never includes sales tax.

type Period = 'month' | 'quarter' | 'year'
type Data = Extract<Report, { period: Period }>
type Cat = 'project' | 'care' | 'app'

const CAT_NAME: Record<string, string> = { project: '建站项目', care: '月费维护', app: 'App 收入', fee: '平台费' }
const CATS: Cat[] = ['project', 'care', 'app']
const KIND: Record<string, string> = {
  deposit: '定金', final: '尾款', addon: '加购', payment: '付款', subscription: '月费', refund: '退款',
  dispute: '争议扣款', app_month: '月度结算', platform_fee: '平台服务费',
}
const STATUS: Record<string, string> = { active: '有效', past_due: '逾期', trialing: '试用', canceled: '已取消', unpaid: '未付', paused: '暂停' }

const usd = (c: number, cents = true) =>
  (c < 0 ? '−' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`)
const day = (d: string | Date | null) => (d ? new Date(d).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }) : '—')
const shortMonth = (m: string) => `${Number(m.slice(5))}月`

function addMonths(m: string, n: number) {
  const [y, mo] = m.split('-').map(Number)
  const i = y * 12 + mo - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}
const thisMonth = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function Delta({ now, before, label, money = true }: { now: number; before: number; label: string; money?: boolean }) {
  const diff = now - before
  const rel = before !== 0 ? ` (${diff >= 0 ? '+' : ''}${((diff / Math.abs(before)) * 100).toFixed(0)}%)` : ''
  const sign = diff > 0 ? '▲' : diff < 0 ? '▼' : '·'
  return (
    <div className="delta">
      {sign} <b className="rv-num">{money ? usd(Math.abs(diff), false) : Math.abs(diff)}</b>
      {rel} 比{label}
    </div>
  )
}

function ago(d: string | Date | null) {
  if (!d) return '从未'
  const mins = Math.round((Date.now() - new Date(d).getTime()) / 60_000)
  return mins < 1 ? '刚刚' : mins < 60 ? `${mins} 分钟前` : mins < 1440 ? `${Math.round(mins / 60)} 小时前` : `${Math.round(mins / 1440)} 天前`
}

export default function Revenue() {
  const [period, setPeriod] = useState<Period>('month')
  const [anchor, setAnchor] = useState(thisMonth)
  const [data, setData] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/revenue?period=${period}&anchor=${anchor}`, { cache: 'no-store' })
      if (r.status === 401) throw new Error('需要先登录')
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      setData(await r.json())
      setError(null)
    } catch (e) {
      setError(String((e as Error).message ?? e))
    }
  }, [period, anchor])

  useEffect(() => {
    void load()
    // The server syncs on its own when the data is over an hour old; look again shortly after.
    const t = setTimeout(load, 15_000)
    return () => clearTimeout(t)
  }, [load])

  const refresh = async () => {
    setSyncing(true)
    setSyncMsg(null)
    try {
      const r = await fetch('/api/revenue/sync', { method: 'POST' })
      const j = await r.json().catch(() => ({}))
      const errs = (j.results ?? []).filter((x: any) => !x.ok).map((x: any) => x.error)
      setSyncMsg(errs.length ? `同步出错：${errs.join('；')}` : null)
      await load()
    } catch (e) {
      setSyncMsg(`同步失败：${String((e as Error).message ?? e)}`)
    } finally {
      setSyncing(false)
    }
  }

  const step = (n: number) => setAnchor((a) => addMonths(a, n * (period === 'year' ? 12 : period === 'quarter' ? 3 : 1)))
  const d = data && 'period' in data ? (data as Data) : null
  const prevWord = period === 'month' ? '上月' : period === 'quarter' ? '上季度' : '去年'
  const lastOk = d?.sync.map((s) => s.lastOkAt).filter(Boolean).sort().reverse()[0] ?? null
  const syncErrors = d?.sync.filter((s) => s.error) ?? []

  return (
    <main className="rv">
      <header className="rv-top">
        <Link href="/live" className="rv-btn" title="回到 Kero Office">← 办公室</Link>
        <h1>收入看板</h1>
        {d?.mode === 'test' && <span className="rv-badge test">测试模式</span>}
        {d?.mode === 'demo' && <span className="rv-badge demo">演示数据</span>}
        {d?.mode === 'live' && <span className="rv-badge">正式</span>}
        <span className="rv-grow" />
        <div className="rv-seg" role="group" aria-label="时间范围">
          {(['month', 'quarter', 'year'] as Period[]).map((p) => (
            <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>
              {p === 'month' ? '月' : p === 'quarter' ? '季度' : '年'}
            </button>
          ))}
        </div>
        <div className="rv-period">
          <button className="rv-btn" onClick={() => step(-1)} aria-label="上一段">‹</button>
          <strong>{d?.label ?? '…'}</strong>
          <button className="rv-btn" onClick={() => step(1)} aria-label="下一段" disabled={anchor >= thisMonth()}>›</button>
        </div>
        <button className="rv-btn" onClick={refresh} disabled={syncing || !d} title={`上次同步：${ago(lastOk)}`}>
          {syncing ? '同步中…' : '刷新'}
          <span className="rv-mute">{syncing ? '' : ago(lastOk)}</span>
        </button>
        <a className="rv-btn" href={`/api/revenue/export?period=${period}&anchor=${anchor}`} download aria-disabled={!d}>
          导出 CSV
        </a>
      </header>

      {error && <div className="rv-note err">读取失败：{error}</div>}
      {syncMsg && <div className="rv-note err">{syncMsg}</div>}
      {syncErrors.map((s) => (
        <div key={s.source} className="rv-note err">
          {s.source === 'stripe' ? 'Stripe' : s.source === 'revenuecat' ? 'RevenueCat' : s.source} 上次同步出错：{s.error}
        </div>
      ))}
      {data && !d && <Setup setup={data.setup} />}
      {d && d.setup.stripe !== 'ok' && d.mode !== 'demo' && d.setup.stripe !== 'missing' && <div className="rv-note err">{d.setup.stripe}</div>}
      {!data && !error && <div className="rv-note">加载中…</div>}

      {d && (
        <>
          <section className="rv-kpis">
            <div className="rv-panel rv-kpi">
              <div className="label">{d.label}总收入</div>
              <div className="value rv-num">{usd(d.totals.gross)}</div>
              <Delta now={d.totals.gross} before={d.prevTotals.gross} label={prevWord} />
            </div>
            <div className="rv-panel rv-kpi">
              <div className="label">到手净额</div>
              <div className="value rv-num">{usd(d.totals.net)}</div>
              <Delta now={d.totals.net} before={d.prevTotals.net} label={prevWord} />
            </div>
            <div className="rv-panel rv-kpi">
              <div className="label">MRR（月费 + App）</div>
              <div className="value rv-num">{usd(d.mrr.total)}</div>
              <Delta now={d.mrr.total} before={d.prevMrr.total} label={prevWord} />
            </div>
            <div className="rv-panel rv-kpi">
              <div className="label">手续费</div>
              <div className="value rv-num">{usd(d.totals.fee)}</div>
              <div className="delta">Stripe、App Store / Google Play</div>
            </div>
            <div className="rv-panel rv-kpi">
              <div className="label">马里兰销售税（代收，不计入收入）</div>
              <div className="value rv-num">{usd(d.salesTax)}</div>
              <div className="delta">{d.storeTax ? `另有 App 商店代缴税 ${usd(d.storeTax)}` : 'Stripe 发票上收的税'}</div>
            </div>
          </section>

          <section className="rv-panel" style={{ marginBottom: 10 }}>
            <h2>
              按月收入 <span className="rv-mute">总额（不含税），按类别堆叠</span>
            </h2>
            <Trend trend={d.trend} />
          </section>

          <section className="rv-grid three">
            <Projects d={d} />
            <Care d={d} prevWord={prevWord} />
            <Apps d={d} />
          </section>

          <section className="rv-panel" style={{ marginBottom: 10 }}>
            <h2>
              最近到账 <span className="rv-mute">{d.label}</span>
            </h2>
            <Recent rows={d.recent} />
          </section>

          <section className="rv-panel">
            <h2>
              待收款 <span className="rv-mute">已开出、未付的 Stripe 发票</span>
            </h2>
            <Open rows={d.open} />
          </section>
        </>
      )}
    </main>
  )
}

function Setup({ setup }: { setup: { stripe: string; apps: string[] } }) {
  return (
    <div className="rv-panel" style={{ maxWidth: 680 }}>
      <h2>还没有连接收入来源</h2>
      <p className="rv-mute" style={{ marginTop: 0 }}>
        在 Vercel 的环境变量里加上只读密钥，页面就会每小时自动同步。密钥只在服务器上用，浏览器永远拿不到。
      </p>
      <ul>
        <li>
          <b>STRIPE_READ_KEY</b>：Stripe 受限密钥（rk_test_…，只读）。{setup.stripe !== 'missing' && <span className="rv-mute">（{setup.stripe}）</span>}
        </li>
        <li>
          <b>REVENUECAT_APPS</b>：<code>App 名:项目 ID:v2 密钥</code>，多个 App 用分号隔开。
        </li>
        <li>
          想先看看样子：设 <b>REVENUE_DEMO=1</b>，页面会显示演示数据。
        </li>
      </ul>
    </div>
  )
}

// ── Stacked monthly bars ───────────────────────────────
function Trend({ trend }: { trend: Data['trend'] }) {
  const [hover, setHover] = useState<number | null>(null)
  // Drawn at the real width so text and bars are never stretched
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(720)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.round(el.clientWidth))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const H = 240
  const L = 56
  const B = 22
  const T = 8
  const max = Math.max(1, ...trend.map((t) => t.project + t.care + t.app))
  const nice = useMemo(() => {
    const raw = max / 4
    const mag = 10 ** Math.floor(Math.log10(raw))
    const stepv = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw
    return { stepv, top: stepv * 4 }
  }, [max])
  const y = (v: number) => T + (H - T - B) * (1 - v / nice.top)
  const slot = (W - L) / trend.length
  const bw = Math.min(36, slot * 0.6)

  return (
    <div className="rv-chart" ref={box} onMouseLeave={() => setHover(null)}>
      <div className="rv-legend">
        {CATS.map((c) => (
          <span key={c}>
            <i style={{ background: `var(--s-${c})` }} />
            {CAT_NAME[c]}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="按月收入，按类别堆叠">
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i}>
            <line className="grid" x1={L} x2={W} y1={y(nice.stepv * i)} y2={y(nice.stepv * i)} />
            <text className="axis" x={L - 6} y={y(nice.stepv * i) + 4} textAnchor="end">
              {usd(nice.stepv * i, false)}
            </text>
          </g>
        ))}
        {trend.map((t, i) => {
          const x = L + slot * i + (slot - bw) / 2
          let base = 0
          const segs = CATS.filter((c) => t[c] > 0)
          return (
            <g key={t.month}>
              <rect className={`hit${hover === i ? ' on' : ''}`} x={L + slot * i} y={T} width={slot} height={H - T - B} onMouseEnter={() => setHover(i)} />
              {segs.map((c, k) => {
                const y0 = y(base)
                base += t[c]
                const y1 = y(base)
                const top = k === segs.length - 1
                const h = Math.max(0, y0 - y1 - (k > 0 ? 2 : 0)) // 2px surface gap between segments
                return top ? (
                  <path key={c} fill={`var(--s-${c})`} pointerEvents="none" d={roundTop(x, y1, bw, h, Math.min(4, h))} />
                ) : (
                  <rect key={c} fill={`var(--s-${c})`} pointerEvents="none" x={x} y={y1} width={bw} height={h} />
                )
              })}
              {(slot >= 34 || i % 2 === 0) && (
                <text className="axis" x={x + bw / 2} y={H - 6} textAnchor="middle">
                  {shortMonth(t.month)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      {hover !== null && (
        <div className="rv-tip" style={{ left: `calc(${((L + slot * hover + slot / 2) / W) * 100}% + 8px)`, top: 30, transform: hover > trend.length * 0.6 ? 'translateX(calc(-100% - 16px))' : undefined }}>
          <strong>{trend[hover].month}</strong>
          {CATS.map((c) => (
            <div key={c}>
              <span>
                <i style={{ background: `var(--s-${c})` }} />
                {CAT_NAME[c]}
              </span>
              <span className="rv-num">{usd(trend[hover][c])}</span>
            </div>
          ))}
          <div style={{ borderTop: '1px solid var(--hm-line)', marginTop: 4, paddingTop: 4 }}>
            <span>合计</span>
            <b className="rv-num">{usd(trend[hover].project + trend[hover].care + trend[hover].app)}</b>
          </div>
        </div>
      )}
    </div>
  )
}

/** A bar segment with 4px rounded top corners (the data end). */
function roundTop(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return ''
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

// ── Sections ───────────────────────────────────────────
function MoneyHead() {
  return (
    <>
      <th className="r">总额</th>
      <th className="r">手续费</th>
      <th className="r">到手净额</th>
    </>
  )
}

function MoneyCells({ m }: { m: { gross: number; fee: number; net: number } }) {
  return (
    <>
      <td className={`r rv-num${m.gross < 0 ? ' neg' : ''}`}>{usd(m.gross)}</td>
      <td className="r rv-num rv-mute">{usd(m.fee)}</td>
      <td className={`r rv-num${m.net < 0 ? ' neg' : ''}`}>{usd(m.net)}</td>
    </>
  )
}

function Projects({ d }: { d: Data }) {
  const c = d.byCategory.project
  return (
    <div className="rv-panel">
      <h2>
        <span className="rv-dot" style={{ background: 'var(--s-project)' }} />
        建站项目 <span className="rv-mute">一次性收入</span>
      </h2>
      <div className="rv-stats">
        <div><span>总额</span><b className="rv-num">{usd(c.gross, false)}</b></div>
        <div><span>到手</span><b className="rv-num">{usd(c.net, false)}</b></div>
        <div><span>项目数</span><b>{d.projects.length}</b></div>
      </div>
      {d.projects.length === 0 ? (
        <div className="rv-empty">这段时间没有建站收款。</div>
      ) : (
        <div className="rv-tablewrap">
          <table>
            <thead><tr><th>客户 / 项目</th><MoneyHead /></tr></thead>
            <tbody>
              {d.projects.map((p) => (
                <tr key={`${p.party}|${p.project}`}>
                  <td>
                    {p.party}
                    <div className="rv-mute" style={{ fontSize: 12 }}>
                      {p.project ?? '—'} {p.kinds.map((k: string) => <span key={k} className="rv-chip">{KIND[k] ?? k}</span>)}
                    </div>
                  </td>
                  <MoneyCells m={p} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Care({ d, prevWord }: { d: Data; prevWord: string }) {
  const c = d.care
  const shown = c.subs.filter((s) => s.status !== 'canceled' || (s.endedAt && new Date(s.endedAt) >= new Date(`${d.anchor}-01`)))
  return (
    <div className="rv-panel">
      <h2>
        <span className="rv-dot" style={{ background: 'var(--s-care)' }} />
        月费维护 <span className="rv-mute">经常性收入</span>
      </h2>
      <div className="rv-stats">
        <div><span>MRR</span><b className="rv-num">{usd(c.mrr, false)}</b></div>
        <div><span>活跃订阅</span><b>{c.active}</b></div>
        <div><span>新增</span><b>{c.started}</b></div>
        <div><span>流失</span><b>{c.churned}</b>{c.churnedMrr > 0 && <span className="rv-num">−{usd(c.churnedMrr, false)}/月</span>}</div>
      </div>
      <div className="rv-mute" style={{ fontSize: 12, marginBottom: 6 }}>
        MRR 比{prevWord}：{c.mrr - c.prevMrr >= 0 ? '+' : '−'}{usd(Math.abs(c.mrr - c.prevMrr), false)} · 本期收款 {usd(c.gross)}，到手 {usd(c.net)}
      </div>
      {shown.length === 0 ? (
        <div className="rv-empty">还没有月费订阅。</div>
      ) : (
        <div className="rv-tablewrap">
          <table>
            <thead><tr><th>客户</th><th>方案</th><th className="r">每月</th><th>状态</th></tr></thead>
            <tbody>
              {shown.slice(0, 20).map((s) => (
                <tr key={s.id}>
                  <td>{s.customer}</td>
                  <td>{s.plan}</td>
                  <td className="r rv-num">{usd(s.mrr, false)}</td>
                  <td>
                    <span className={`rv-chip${s.status === 'past_due' ? ' late' : ''}`}>{STATUS[s.status] ?? s.status}</span>
                    {s.endedAt && <span className="rv-mute" style={{ fontSize: 12 }}>{day(s.endedAt)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Apps({ d }: { d: Data }) {
  return (
    <div className="rv-panel">
      <h2>
        <span className="rv-dot" style={{ background: 'var(--s-app)' }} />
        App 收入 <span className="rv-mute">RevenueCat，按 App 分开</span>
      </h2>
      {d.apps.length === 0 ? (
        <div className="rv-empty">{d.setup.apps.length ? '等第一次同步完成…' : '还没有连接 RevenueCat（REVENUECAT_APPS）。'}</div>
      ) : (
        d.apps.map((a) => (
          <div key={a.app} style={{ marginBottom: 12 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>{a.app}</div>
            <div className="rv-stats">
              <div><span>MRR</span><b className="rv-num">{a.mrr === null ? '—' : usd(a.mrr, false)}</b></div>
              <div><span>活跃订阅</span><b>{a.actives ?? '—'}</b></div>
              <div><span>试用中</span><b>{a.trials ?? '—'}</b></div>
              <div><span>试用转化</span><b>{pct(a.trialConversion)}</b></div>
              <div><span>退款</span><b>{a.refunds ?? '—'}</b>{a.refundRate !== null && <span>{pct(a.refundRate)}</span>}</div>
            </div>
            <div className="rv-tablewrap">
              <table>
                <thead><tr><th>本期</th><MoneyHead /></tr></thead>
                <tbody><tr><td className="rv-mute">商店代缴税 {usd(a.tax)}</td><MoneyCells m={a} /></tr></tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  )
}

function Recent({ rows }: { rows: Data['recent'] }) {
  if (!rows.length) return <div className="rv-empty">这段时间没有到账。</div>
  return (
    <div className="rv-tablewrap">
      <table>
        <thead>
          <tr>
            <th>日期</th><th>来源</th><th>类别</th><th>客户 / App</th>
            <th className="r">总额</th><th className="r">销售税</th><th className="r">手续费</th><th className="r">到手净额</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="rv-num">{day(r.at)}</td>
              <td>{r.source === 'stripe' ? 'Stripe' : 'RevenueCat'}</td>
              <td>
                {r.category !== 'fee' && <span className="rv-dot" style={{ background: `var(--s-${r.category})` }} />}
                {CAT_NAME[r.category] ?? r.category} <span className="rv-chip">{KIND[r.kind] ?? r.kind}</span>
              </td>
              <td>
                {r.party}
                {r.project && <div className="rv-mute" style={{ fontSize: 12 }}>{r.project}</div>}
              </td>
              <td className={`r rv-num${r.gross < 0 ? ' neg' : ''}`}>{usd(r.gross)}</td>
              <td className="r rv-num rv-mute">{r.tax ? usd(r.tax) : '—'}</td>
              <td className="r rv-num rv-mute">{usd(r.fee)}</td>
              <td className={`r rv-num${r.net < 0 ? ' neg' : ''}`}>{usd(r.net)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Open({ rows }: { rows: Data['open'] }) {
  if (!rows.length) return <div className="rv-empty">没有未付的发票。</div>
  const now = Date.now()
  const total = rows.reduce((n, r) => n + r.amountDue, 0)
  return (
    <div className="rv-tablewrap">
      <table>
        <thead>
          <tr><th>发票</th><th>客户</th><th>项目</th><th>开出</th><th>到期</th><th className="r">待收（含税）</th><th className="r">其中销售税</th></tr>
        </thead>
        <tbody>
          {rows.map((o) => {
            const late = o.dueAt && new Date(o.dueAt).getTime() < now
            return (
              <tr key={o.id}>
                <td>{o.url ? <a href={o.url} target="_blank" rel="noreferrer noopener">{o.number ?? '发票'}</a> : o.number ?? '—'}</td>
                <td>{o.customer}</td>
                <td>{o.project ?? '—'}</td>
                <td className="rv-num">{day(o.createdAt)}</td>
                <td className="rv-num">{day(o.dueAt)} {late && <span className="rv-chip late">逾期</span>}</td>
                <td className="r rv-num">{usd(o.amountDue)}</td>
                <td className="r rv-num rv-mute">{o.tax ? usd(o.tax) : '—'}</td>
              </tr>
            )
          })}
          <tr>
            <td colSpan={5}><b>合计</b></td>
            <td className="r rv-num"><b>{usd(total)}</b></td>
            <td />
          </tr>
        </tbody>
      </table>
    </div>
  )
}
