'use client'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Account, Category, Unread, View } from './api'
import { accountBadge, accountName, boxSlot, sortAccounts } from './api'

// Shared chrome for Hive Mail (design direction B, "soft cards"): the sidebar,
// theme toggle, phone tabs, icons and the drag handles between panes.

/** Kero Office mark: a little frog face. */
export function KeroMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" role="img" aria-label="Kero Office">
      <ellipse cx="14" cy="17.5" rx="12" ry="8.8" fill="#7cc96a" />
      <circle cx="8.4" cy="9.4" r="4.9" fill="#7cc96a" />
      <circle cx="19.6" cy="9.4" r="4.9" fill="#7cc96a" />
      <circle cx="8.4" cy="9" r="2.7" fill="#fff" />
      <circle cx="19.6" cy="9" r="2.7" fill="#fff" />
      <circle cx="8.9" cy="9.3" r="1.5" fill="#2b2320" />
      <circle cx="19.1" cy="9.3" r="1.5" fill="#2b2320" />
      <ellipse cx="6.6" cy="17.2" rx="1.8" ry="1.1" fill="#ff9db0" />
      <ellipse cx="21.4" cy="17.2" rx="1.8" ry="1.1" fill="#ff9db0" />
      <path d="M10.6 18.4q3.4 2.8 6.8 0" stroke="#3f7a35" strokeWidth="1.6" strokeLinecap="round" fill="none" />
    </svg>
  )
}
export const HiveMark = KeroMark

const ICONS: Record<string, string> = {
  people: 'M8 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 13.5c.6-2.3 2.6-3.5 5-3.5s4.4 1.2 5 3.5',
  action: 'M3.5 14V2.5h8l-1.5 3 1.5 3h-8',
  notify: 'M4 11V7.5a4 4 0 0 1 8 0V11l1 1.5H3zM6.5 14h3',
  promo: 'M2.5 2.5h5l6 6-5 5-6-6zM5.5 5.5h.01',
  starred: 'M8 2.2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.4l-3.6 1.9.7-4L2.2 6.5l4-.6z',
  sent: 'M2.5 8 13.5 2.5 9.5 13.5 7.5 9z',
  junk: 'M8 2.5 14 13H2zM8 6.5v3M8 11.2v.1',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9',
  subs: 'M2.5 4.5h11v7h-11zM2.5 4.5 8 9l5.5-4.5',
  archive: 'M2.5 3.5h11v3h-11zM3.5 6.5v6h9v-6M6.5 9h3',
  unread: 'M2.5 4.5h11v7h-11zM2.5 4.5 8 9l5.5-4.5M12.5 3.5a1.5 1.5 0 1 0 0 .01',
  back: 'M10 3 5 8l5 5',
  search: 'M7 2a5 5 0 1 1 0 10A5 5 0 0 1 7 2zM11 11l3.5 3.5',
  sun: 'M8 2v1.5M8 12.5V14M2 8h1.5M12.5 8H14M3.8 3.8l1 1M11.2 11.2l1 1M3.8 12.2l1-1M11.2 4.8l1-1M8 5.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6z',
  moon: 'M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z',
  clip: 'M13 7.5 8 12.5a3 3 0 0 1-4.3-4.3l5.3-5.3a2 2 0 0 1 2.9 2.9L6.6 11a1 1 0 0 1-1.4-1.4L10 4.8',
  file: 'M4 1.5h5l3.5 3.5v9.5H4zM9 1.5V5h3.5',
  image: 'M2.5 3h11v10h-11zM2.5 11l3.5-3.5 3 3 1.5-1.5 3 3M10.5 6.2h.01',
  close: 'M4 4l8 8M12 4l-8 8',
  download: 'M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10',
  open: 'M9 2.5h4.5V7M13.5 2.5 7.5 8.5M12 9.5v4H2.5V4h4',
  inbox: 'M2 9.5 4 3h8l2 6.5V13H2zM2 9.5h3.5l1 1.5h3l1-1.5H14',
  done: 'M3 8.5l3 3 7-7',
  chev: 'M4.5 6.5 8 10l3.5-3.5',
  plus: 'M8 3.5v9M3.5 8h9',
  tag: 'M2.5 2.5h5l6 6-5 5-6-6zM5.5 5.5h.01',
}

export function Glyph({ name, size = 15 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
      <path d={ICONS[name] ?? ''} />
    </svg>
  )
}

// ── Theme ─────────────────────────────────────────────
type Theme = 'light' | 'dark'

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('dark')
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')
  }, [])
  const flip = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try {
      localStorage.setItem('hive:theme', next)
    } catch {}
    setTheme(next)
  }
  return (
    <button className="hm-icon-btn" onClick={flip} aria-label={theme === 'dark' ? '切换到浅色' : '切换到深色'} title={theme === 'dark' ? '浅色' : '深色'}>
      <Glyph name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  )
}

// ── Sidebar ───────────────────────────────────────────
// ── Push notifications (lib/push.ts, public/sw.js) ─────
type PushState = 'loading' | 'unsupported' | 'install' | 'off' | 'on' | 'busy' | 'denied' | 'unset' | 'desktop'

/** The Kero Office desktop app (Tauri on Windows = WebView2, which exposes chrome.webview). WebView2 has no Web Push
 *  service and denies notifications on its own, so the app can't subscribe; say so instead of "denied". */
export const inDesktopApp = () => typeof window !== 'undefined' && !!(window as { chrome?: { webview?: unknown } }).chrome?.webview

const urlKey = (b64u: string) => {
  const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

/** Web Push on this device: its state and the one click that turns it on (or sends a test once on). Shared by the
 *  mail toolbar and the office's first-run tour. */
export function usePush() {
  const [state, setState] = useState<PushState>('loading')
  const [key, setKey] = useState<string | null>(null)

  useEffect(() => {
    ;(async () => {
      if (inDesktopApp()) return setState('desktop')
      if (!('serviceWorker' in navigator)) return setState('unsupported')
      const reg = await navigator.serviceWorker.register('/sw.js').catch(() => null)
      if (!('PushManager' in window) || !reg) {
        // iPhone: Web Push only exists in the Home Screen app.
        const ios = /iPhone|iPad/.test(navigator.userAgent)
        return setState(ios ? 'install' : 'unsupported')
      }
      const info = await fetch('/api/push').then((r) => (r.ok ? r.json() : null)).catch(() => null)
      if (!info?.configured || !info.publicKey) return setState('unset')
      setKey(info.publicKey)
      if (Notification.permission === 'denied') return setState('denied')
      const sub = await reg.pushManager.getSubscription()
      setState(sub && Notification.permission === 'granted' ? 'on' : 'off')
    })().catch(() => setState('unsupported'))
  }, [])

  const click = async () => {
    if (state === 'install') return alert('iPhone 上要先在 Safari 里「分享 → 添加到主屏幕」，再从主屏幕打开 Kero Office 开启推送。')
    if (state === 'desktop')
      return alert('桌面版 Kero Office 暂时收不到推送（Windows 的内置浏览器不支持网页推送，所以系统通知里也没有 Kero Office）。\n\n电脑上想收：用 Chrome 或 Edge 打开 kero-office.vercel.app，点 🔔 开启。手机上开一次就最重要。')
    if (state === 'denied')
      return alert('这个浏览器拒绝了通知。点网址栏左边的 🔒（网站设置）→ 通知 → 允许，刷新页面后再点一次。')
    if (state === 'unset') return alert('服务器还没配 VAPID 密钥（见 .env.example 的 Push 一节）。')
    if (state === 'unsupported') return alert('这个浏览器不支持推送。')
    if (state === 'on') {
      setState('busy')
      const r = await fetch('/api/push/test', { method: 'POST' }).then((x) => x.json()).catch(() => null)
      setState('on')
      if (!r?.sent) alert('测试推送没发出去，稍后再试。')
      return
    }
    if (state !== 'off' || !key) return
    setState('busy')
    try {
      if ((await Notification.requestPermission()) !== 'granted') return setState('denied')
      const reg = await navigator.serviceWorker.ready
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKey(key) }))
      const res = await fetch('/api/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sub.toJSON()) })
      if (!res.ok) throw new Error(String(res.status))
      setState('on')
      await fetch('/api/push/test', { method: 'POST' }).catch(() => {})
    } catch {
      setState('off')
      alert('开启推送失败，稍后再试。')
    }
  }

  return { state, click }
}

export function PushToggle() {
  const { state, click } = usePush()
  if (state === 'loading' || state === 'unsupported') return null
  const label =
    state === 'on' ? '推送已开启 · 点一下发测试' : state === 'busy' ? '处理中…' : state === 'install' ? '添加到主屏幕后才能推送' : state === 'desktop' ? '桌面版暂时收不到推送' : '开启推送'
  return (
    <button className={`hm-icon-btn${state === 'on' ? ' on' : ''}`} onClick={click} disabled={state === 'busy'} aria-label={label} title={label}>
      <Glyph name="notify" />
    </button>
  )
}

export const SPACE_ITEMS: Array<{ view: View; name: string }> = [
  { view: 'people', name: '人' },
  { view: 'action', name: '需要处理' },
  { view: 'notify', name: '通知' },
  { view: 'promo', name: '推广' },
]
export const MORE_ITEMS: Array<{ view: View | 'subs'; name: string }> = [
  { view: 'starred', name: '星标' },
  { view: 'sent', name: '已发送' },
  { view: 'subs', name: '订阅与退订' },
  { view: 'junk', name: '垃圾邮件' },
  { view: 'trash', name: '垃圾箱' },
]

export const viewHref = (v: View | 'subs') => (v === 'subs' ? '/mail/subscriptions' : v === 'people' ? '/mail' : `/mail?view=${v}`)

/** A sidebar section that folds; open / closed is remembered per section. */
function useFold(key: string, initial: boolean) {
  const [open, setOpen] = useState(initial)
  useEffect(() => {
    try {
      const v = localStorage.getItem(`hive:fold:${key}`)
      if (v === '0' || v === '1') setOpen(v === '1')
    } catch {}
  }, [key])
  const toggle = () =>
    setOpen((o) => {
      try {
        localStorage.setItem(`hive:fold:${key}`, o ? '0' : '1')
      } catch {}
      return !o
    })
  return { open, toggle }
}

function FoldHead({ label, fold, extra }: { label: string; fold: { open: boolean; toggle: () => void }; extra?: React.ReactNode }) {
  return (
    <button className={`hm-nav-head hm-fold${fold.open ? ' open' : ''}`} aria-expanded={fold.open} onClick={fold.toggle}>
      <span>{label}</span>
      {extra}
      <span className="hm-fold-chev" aria-hidden="true">
        <Glyph name="chev" size={12} />
      </span>
    </button>
  )
}

export const ALL_BOXES = 'all'
export const boxHref = (id: string) => `/mail?box=${encodeURIComponent(id)}`

/** A mailbox's little square: G / Y / S, tinted per mailbox kind. */
export function BoxBadge({ account, size = 20 }: { account: { kind: string; address: string }; size?: number }) {
  return (
    <span className={`hm-account-badge av-${boxSlot(account)}`} style={{ width: size, height: size, flexBasis: size, fontSize: size * 0.45 }} aria-hidden="true">
      {accountBadge(account)}
    </span>
  )
}

export function Sidebar({
  current,
  unread,
  accounts,
  museOn,
  onPick,
  box,
  accountUnread,
  onPickBox,
  categories,
  activeCategory,
  onPickCategory,
  onNewCategory,
  onDeleteCategory,
}: {
  current: View | 'subs'
  unread: Unread | null
  accounts: Account[]
  museOn: boolean
  /** In the mail page: switch views without a navigation. Elsewhere: links. */
  onPick?: (v: View) => void
  /** Selected mailbox: an account id or 'all'. */
  box?: string | null
  accountUnread?: Record<string, number> | null
  onPickBox?: (id: string) => void
  /** Jason's own categories (AI labels from a sentence). */
  categories?: Category[] | null
  activeCategory?: string | null
  onPickCategory?: (name: string) => void
  onNewCategory?: () => void
  onDeleteCategory?: (c: Category) => void
}) {
  const item = (v: View | 'subs', name: string, badge?: number, space = false) => {
    const on = current === v
    const cls = `hm-nav-item${space ? ' space' : ''}${on ? ' on' : ''}`
    const inner = (
      <>
        <span className="hm-nav-icon">
          <Glyph name={v} size={space ? 13 : 15} />
        </span>
        <span className="hm-nav-name">{name}</span>
        {badge ? <span className="hm-nav-badge">{badge > 999 ? '999+' : badge}</span> : null}
      </>
    )
    if (onPick && v !== 'subs') {
      return (
        <button key={v} className={cls} aria-current={on ? 'page' : undefined} onClick={() => onPick(v)}>
          {inner}
        </button>
      )
    }
    return (
      <Link key={v} href={viewHref(v)} className={cls} aria-current={on ? 'page' : undefined}>
        {inner}
      </Link>
    )
  }

  const boxes = sortAccounts(accounts)
  const foldBoxes = useFold('boxes', true)
  const foldSpaces = useFold('spaces', true)
  const foldMore = useFold('more', true)
  const foldStatus = useFold('status', false)
  const bad = accounts.filter((a) => a.lastError).length
  const total = Object.values(accountUnread ?? {}).reduce((a, b) => a + b, 0)
  const boxItem = (id: string, label: string, badge: React.ReactNode, n: number, title: string, sub?: string, bad?: boolean) => {
    const on = box === id && current !== 'subs'
    const cls = `hm-nav-item hm-box${on ? ' on' : ''}`
    const inner = (
      <>
        {badge}
        <span className="hm-box-text">
          <span className="hm-nav-name">{label}</span>
          {sub ? <span className="hm-box-sub">{sub}</span> : null}
        </span>
        {bad ? <span className="hm-dot bad" aria-label="同步出错" /> : null}
        {n ? <span className="hm-nav-badge">{n > 999 ? '999+' : n}</span> : null}
      </>
    )
    return onPickBox ? (
      <button key={id} className={cls} title={title} aria-current={on ? 'page' : undefined} onClick={() => onPickBox(id)}>
        {inner}
      </button>
    ) : (
      <Link key={id} href={boxHref(id)} className={cls} title={title}>
        {inner}
      </Link>
    )
  }

  return (
    <aside className="hm-side" aria-label="邮箱">
      <div className="hm-side-head">
        <Link href="/live" title="回到 Kero Office" style={{ display: 'contents', color: 'inherit', textDecoration: 'none' }}>
          <HiveMark />
          <span className="hm-side-title">Kero Office</span>
        </Link>
        <PushToggle />
        <ThemeToggle />
      </div>

      {boxes.length > 0 && (
        <nav className="hm-nav" aria-label="邮箱">
          <FoldHead label="邮箱" fold={foldBoxes} />
          {/* Folded: only the mailbox you are in stays visible. */}
          {boxes.filter((a) => foldBoxes.open || a.id === box).map((a) =>
            boxItem(
              a.id,
              accountName(a),
              <BoxBadge account={a} />,
              accountUnread?.[a.id] ?? 0,
              `${a.address} · ${a.lastError ? `同步出错：${a.lastError}` : `同步：${syncText(a)}`}`,
              a.lastError ? '同步出错' : !a.backfillDone && a.kind !== 'cloudflare' ? '导入中' : undefined,
              Boolean(a.lastError),
            ),
          )}
          {boxes.length > 1 &&
            (foldBoxes.open || box === ALL_BOXES) &&
            boxItem(
              ALL_BOXES,
              '全部邮箱',
              <span className="hm-account-badge all" aria-hidden="true">
                <Glyph name="inbox" size={12} />
              </span>,
              total,
              '所有邮箱放在一起看',
            )}
        </nav>
      )}

      <nav className="hm-nav" aria-label="分类">
        <FoldHead label="分类" fold={foldSpaces} />
        {SPACE_ITEMS.filter((s) => (s.view !== 'action' || museOn) && (foldSpaces.open || s.view === current)).map((s) =>
          item(s.view, s.name, unread?.[s.view as keyof Unread], true),
        )}
        {(categories ?? [])
          .filter((c) => foldSpaces.open || activeCategory === c.name)
          .map((c) => {
            const on = current === 'inbox' && activeCategory === c.name
            const inner = (
              <>
                <span className="hm-nav-icon">
                  <Glyph name="tag" size={13} />
                </span>
                <span className="hm-nav-name">{c.name}</span>
                {c.unread ? <span className="hm-nav-badge">{c.unread > 999 ? '999+' : c.unread}</span> : null}
              </>
            )
            return (
              <div key={c.id} className="hm-cat-row">
                {onPickCategory ? (
                  <button className={`hm-nav-item space${on ? ' on' : ''}`} title={c.prompt} onClick={() => onPickCategory(c.name)}>
                    {inner}
                  </button>
                ) : (
                  <Link className="hm-nav-item space" title={c.prompt} href={`/mail?view=inbox&label=${encodeURIComponent(c.name)}`}>
                    {inner}
                  </Link>
                )}
                {onDeleteCategory && (
                  <button className="hm-cat-del" aria-label={`删除分类 ${c.name}`} title="删除这个分类" onClick={() => onDeleteCategory(c)}>
                    <Glyph name="close" size={11} />
                  </button>
                )}
              </div>
            )
          })}
        {onNewCategory && museOn && foldSpaces.open && (
          <button className="hm-nav-item hm-cat-new" onClick={onNewCategory}>
            <span className="hm-nav-icon">
              <Glyph name="plus" size={13} />
            </span>
            <span className="hm-nav-name">新分类</span>
          </button>
        )}
      </nav>

      <nav className="hm-nav" aria-label="更多">
        <FoldHead label="更多" fold={foldMore} />
        {MORE_ITEMS.filter((s) => foldMore.open || s.view === current).map((s) => item(s.view, s.name))}
      </nav>

      <div style={{ flex: 1 }} />
      {boxes.length > 0 && (
        <div className="hm-accounts" aria-label="连接状态">
          <FoldHead
            label="连接状态"
            fold={foldStatus}
            extra={
              !foldStatus.open && (
                <span className="hm-fold-sum">
                  {bad ? `${bad} 个出错` : '全部正常'}
                  {boxes.map((a) => (
                    <span key={a.id} className={`hm-dot${a.lastError ? ' bad' : ''}`} aria-hidden="true" />
                  ))}
                </span>
              )
            }
          />
          {foldStatus.open && boxes.map((a) => (
            <div key={a.id} className="hm-account" title={a.lastError ? `同步出错：${a.lastError}` : a.address}>
              <BoxBadge account={a} size={18} />
              <span className="hm-account-name">{accountName(a)}</span>
              <span className="hm-account-state">{a.lastError ? '同步出错' : syncText(a)}</span>
              <span className={`hm-dot${a.lastError ? ' bad' : ''}`} aria-label={a.lastError ? '同步出错' : '正常'} />
            </div>
          ))}
        </div>
      )}
    </aside>
  )
}

function syncText(a: Account): string {
  if (!a.lastSyncedAt) return '等待同步'
  const mins = Math.round((Date.now() - new Date(a.lastSyncedAt).getTime()) / 60_000)
  const ago = mins < 1 ? '刚刚' : mins < 60 ? `${mins} 分钟前` : mins < 1440 ? `${Math.round(mins / 60)} 小时前` : `${Math.round(mins / 1440)} 天前`
  return a.backfillDone || a.kind === 'cloudflare' ? ago : `导入中 · ${ago}`
}

/** Phone bottom tabs. */
export function Tabs({ current }: { current: 'mail' | 'subs' }) {
  return (
    <nav className="hm-tabs" aria-label="Kero Office">
      <Link href="/live">
        <HiveMark size={18} />
        办公室
      </Link>
      <Link href="/mail" aria-current={current === 'mail' ? 'page' : undefined}>
        <Glyph name="people" size={18} />
        邮件
      </Link>
      <Link href="/mail/subscriptions" aria-current={current === 'subs' ? 'page' : undefined}>
        <Glyph name="subs" size={18} />
        退订
      </Link>
    </nav>
  )
}

// ── Resizable panes ───────────────────────────────────
/** Width that the user drags with a handle; remembered per pane. */
export function usePaneWidth(key: string, initial: number, min: number, max: number) {
  const [width, setWidth] = useState(initial)
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(`hive:pane:${key}`))
      if (saved >= min && saved <= max) setWidth(saved)
    } catch {}
  }, [key, min, max])
  const save = useCallback(
    (w: number) => {
      try {
        localStorage.setItem(`hive:pane:${key}`, String(Math.round(w)))
      } catch {}
    },
    [key],
  )
  return { width, setWidth, save, min, max }
}

export function ResizeHandle({
  pane,
  label,
}: {
  pane: ReturnType<typeof usePaneWidth>
  label: string
}) {
  const start = useRef<{ x: number; w: number } | null>(null)
  const clamp = (w: number) => Math.min(pane.max, Math.max(pane.min, w))

  const onPointerDown = (e: React.PointerEvent) => {
    start.current = { x: e.clientX, w: pane.width }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    document.body.classList.add('hm-resizing')
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return
    pane.setWidth(clamp(start.current.w + e.clientX - start.current.x))
  }
  const onPointerUp = () => {
    if (!start.current) return
    start.current = null
    document.body.classList.remove('hm-resizing')
    pane.save(pane.width)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 48 : 16
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      const w = clamp(pane.width + (e.key === 'ArrowRight' ? step : -step))
      pane.setWidth(w)
      pane.save(w)
    }
  }
  return (
    <div
      className="hm-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(pane.width)}
      aria-valuemin={pane.min}
      aria-valuemax={pane.max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        pane.setWidth(clamp((pane.min + pane.max) / 2))
      }}
    >
      <span />
    </div>
  )
}
