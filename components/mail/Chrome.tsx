'use client'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { officeVeil, useLeave } from '@/components/live/leave'
import type { Account, Category, Unread, View } from './api'
import { t as tr, tx, useLang } from '@/lib/live/i18n'
import { accountBadge, accountName, boxSlot, sortAccounts } from './api'

// Shared chrome for Kero Office mail (design direction B, "soft cards"): the sidebar,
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
  gear: 'M8 5.6a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8zM8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1',
  reply: 'M6.5 4 2.5 8l4 4M2.5 8h7a4 4 0 0 1 4 4',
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
      localStorage.setItem('kero:theme', next)
    } catch {}
    setTheme(next)
  }
  return (
    <button className="hm-icon-btn" onClick={flip} aria-label={theme === 'dark' ? tr('切换到浅色') : tr('切换到深色')} title={theme === 'dark' ? tr('浅色') : tr('深色')}>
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
    if (state === 'install') return alert(tr('iPhone 上要先在 Safari 里「分享 → 添加到主屏幕」，再从主屏幕打开 Kero Office 开启推送。'))
    if (state === 'desktop')
      return alert(tr('桌面版 Kero Office 暂时收不到推送（Windows 的内置浏览器不支持网页推送，所以系统通知里也没有 Kero Office）。\n\n电脑上想收：用 Chrome 或 Edge 打开 kero-office.vercel.app，点 🔔 开启。手机上开一次就最重要。'))
    if (state === 'denied')
      return alert(tr('这个浏览器拒绝了通知。点网址栏左边的 🔒（网站设置）→ 通知 → 允许，刷新页面后再点一次。'))
    if (state === 'unset') return alert(tr('服务器还没配 VAPID 密钥（见 .env.example 的 Push 一节）。'))
    if (state === 'unsupported') return alert(tr('这个浏览器不支持推送。'))
    if (state === 'on') {
      setState('busy')
      const r = await fetch('/api/push/test', { method: 'POST' }).then((x) => x.json()).catch(() => null)
      setState('on')
      if (!r?.sent) alert(tr('测试推送没发出去，稍后再试。'))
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
      alert(tr('开启推送失败，稍后再试。'))
    }
  }

  return { state, click }
}

export function PushToggle() {
  const { state, click } = usePush()
  if (state === 'loading' || state === 'unsupported') return null
  const label =
    state === 'on' ? tr('推送已开启 · 点一下发测试') : state === 'busy' ? tr('处理中…') : state === 'install' ? tr('添加到主屏幕后才能推送') : state === 'desktop' ? tr('桌面版暂时收不到推送') : tr('开启推送')
  return (
    <button className={`hm-icon-btn${state === 'on' ? ' on' : ''}`} onClick={click} disabled={state === 'busy'} aria-label={label} title={label}>
      <Glyph name="notify" />
    </button>
  )
}

// 分拣筐: what the mail AI sorts into. 要回的 is the 需要处理 label (only while the AI is on).
export const SPACE_ITEMS: Array<{ view: View; name: string; emoji: string }> = [
  { view: 'action', name: '要回的', emoji: '📌' },
  { view: 'people', name: '人', emoji: '🙂' },
  { view: 'notify', name: '通知', emoji: '🔔' },
  { view: 'promo', name: '推广', emoji: '🏷️' },
]
export const MORE_ITEMS: Array<{ view: View; name: string }> = [
  { view: 'starred', name: '星标' },
  { view: 'sent', name: '已发送' },
  { view: 'junk', name: '垃圾邮件' },
  { view: 'trash', name: '垃圾箱' },
]

export const viewHref = (v: View | 'subs') => (v === 'subs' ? '/mail/subscriptions' : v === 'people' ? '/mail' : `/mail?view=${v}`)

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

/** 蜜柚, the bee who runs the 收件台 in the office (same emote sheet as the office: public/live/sprites/bee-emotes.webp). */
const BEE_FRAMES = ['working', 'waiting', 'done', 'idle', 'sleeping', 'error'] as const
export function Bee({ mood = 'idle', size = 30 }: { mood?: (typeof BEE_FRAMES)[number]; size?: number }) {
  const i = BEE_FRAMES.indexOf(mood)
  return <span className="hm-bee" aria-hidden="true" style={{ width: size, height: size, backgroundPosition: `${(i / (BEE_FRAMES.length - 1)) * 100}% 0` }} />
}

/** Mailboxes as one row of pills (desktop top bar, and the same row on the phone): one tap switches. */
export function BoxPills({
  accounts,
  box,
  accountUnread,
  onPick,
}: {
  accounts: Account[]
  box: string | null
  accountUnread?: Record<string, number> | null
  onPick: (id: string) => void
}) {
  const boxes = sortAccounts(accounts)
  if (!boxes.length) return null
  const total = Object.values(accountUnread ?? {}).reduce((a, b) => a + b, 0)
  const pill = (id: string, label: string, n: number, title: string, bad = false) => (
    <button key={id} className="hm-pill" aria-pressed={box === id} title={title} onClick={() => onPick(id)}>
      {bad && <span className="hm-dot bad" aria-label={tr('同步出错')} />}
      {label}
      {n ? <span className="hm-pill-n">{n > 999 ? '999+' : n}</span> : null}
    </button>
  )
  return (
    <div className="hm-boxes" role="group" aria-label={tr('切换邮箱')}>
      {boxes.length > 1 && pill(ALL_BOXES, tr('全部'), total, tr('所有邮箱放在一起看'))}
      {boxes.map((a) =>
        pill(a.id, accountName(a), accountUnread?.[a.id] ?? 0, a.lastError ? `${a.address} · ${tr('同步出错：')}${a.lastError}` : a.address, Boolean(a.lastError)),
      )}
    </div>
  )
}

/** The top bar of every mail page: back to the office, 蜜柚's desk, the mailboxes, search and 管理. */
export function MailTop({
  boxes,
  search,
  onManage,
  mood = 'idle',
}: {
  boxes?: React.ReactNode
  search?: React.ReactNode
  onManage?: () => void
  mood?: (typeof BEE_FRAMES)[number]
}) {
  const leave = useLeave('mail')
  // warm the office's 3D code while reading mail, so going back does not wait for it
  useEffect(() => {
    const id = window.setTimeout(() => void import('@/components/live/baked').catch(() => {}), 2000)
    return () => window.clearTimeout(id)
  }, [])
  return (
    <header className="hm-top">
      <Link href="/live" className="hm-home" title={tr('回到办公室')} onClick={(e) => leave(e, officeVeil())}>
        <span className="hm-home-frog">
          <KeroMark size={20} />
        </span>
        <span className="hm-home-text">{tr('回办公室')}</span>
      </Link>
      <div className="hm-desk">
        <Bee mood={mood} size={36} />
        <span>
          <b>{tr('收件台')}</b>
          <small>{tr('蜜柚帮你分拣')}</small>
        </span>
      </div>
      {boxes}
      <span className="hm-top-gap" />
      {search}
      <PushToggle />
      {onManage && (
        <button className="hm-icon-btn hm-round" onClick={onManage} aria-label={tr('管理收件台')} title={tr('管理收件台：邮箱、分类、订阅清理')}>
          <Glyph name="gear" size={17} />
        </button>
      )}
    </header>
  )
}

export function Sidebar({
  current,
  unread,
  museOn,
  onPick,
  categories,
  activeCategory,
  onPickCategory,
  onNewCategory,
  onManage,
}: {
  current: View | 'subs'
  unread: Unread | null
  museOn: boolean
  /** In the mail page: switch views without a navigation. Elsewhere: links. */
  onPick?: (v: View) => void
  /** Jason's own categories (AI labels from a sentence). */
  categories?: Category[] | null
  activeCategory?: string | null
  onPickCategory?: (name: string) => void
  onNewCategory?: () => void
  /** 编辑 next to 我的分类: opens 管理收件台, where each category is edited */
  onManage?: () => void
}) {
  const link = (key: string, href: string, cls: string, on: boolean, inner: React.ReactNode, click?: () => void, title?: string) =>
    click ? (
      <button key={key} className={cls} aria-current={on ? 'page' : undefined} onClick={click} title={title}>
        {inner}
      </button>
    ) : (
      <Link key={key} href={href} className={cls} aria-current={on ? 'page' : undefined} title={title}>
        {inner}
      </Link>
    )
  const badge = (n?: number) => (n ? <span className="hm-nav-badge">{n > 999 ? '999+' : n}</span> : null)

  return (
    <aside className="hm-side hm-panel" aria-label={tr('分拣')}>
      <nav className="hm-nav" aria-label={tr('分拣筐')}>
        {SPACE_ITEMS.filter((s) => s.view !== 'action' || museOn).map((s) => {
          const on = current === s.view
          return link(
            s.view,
            viewHref(s.view),
            `hm-nav-item${on ? ' on' : ''}`,
            on,
            <>
              <span className="hm-nav-emoji">{s.emoji}</span>
              <span className="hm-nav-name">{tr(s.name)}</span>
              {badge(unread?.[s.view as keyof Unread])}
            </>,
            onPick ? () => onPick(s.view) : undefined,
          )
        })}
      </nav>

      {(museOn || (categories ?? []).length > 0) && (
        <nav className="hm-nav" aria-label={tr('我的分类')}>
          <div className="hm-nav-head hm-nav-head-row">
            <span>{tr('我的分类')}</span>
            {onManage && (categories ?? []).length > 0 && (
              <button className="hm-nav-edit" onClick={onManage}>
                {tr('编辑')}
              </button>
            )}
          </div>
          {(categories ?? []).map((c) => {
            const on = current === 'inbox' && activeCategory === c.name
            return link(
              c.id,
              `/mail?view=inbox&label=${encodeURIComponent(c.name)}`,
              `hm-nav-item${on ? ' on' : ''}`,
              on,
              <>
                <span className="hm-nav-emoji">
                  <Glyph name="tag" size={14} />
                </span>
                <span className="hm-nav-name">{c.name}</span>
                {badge(c.unread)}
              </>,
              onPickCategory ? () => onPickCategory(c.name) : undefined,
              c.prompt,
            )
          })}
          {onNewCategory && museOn && (
            <button className="hm-nav-item hm-cat-new" onClick={onNewCategory}>
              <span className="hm-nav-emoji">
                <Glyph name="plus" size={14} />
              </span>
              <span className="hm-nav-name">{tr('用一句话加分类')}</span>
            </button>
          )}
        </nav>
      )}

      <nav className="hm-nav" aria-label={tr('更多')}>
        <div className="hm-nav-head">{tr('更多')}</div>
        <div className="hm-more-row">
          {MORE_ITEMS.map((s) => {
            const on = current === s.view
            return link(
              s.view,
              viewHref(s.view),
              `hm-mini${on ? ' on' : ''}`,
              on,
              <>
                {tr(s.name)}
                {s.view === 'junk' ? badge(unread?.junk) : null}
              </>,
              onPick ? () => onPick(s.view) : undefined,
            )
          })}
        </div>
      </nav>

      <div style={{ flex: 1 }} />
      <Link href="/mail/subscriptions" className={`hm-subs-card${current === 'subs' ? ' on' : ''}`}>
        <Bee mood="done" size={34} />
        <span>
          {tr('订阅清理')}
          <small>{tr('蜜柚帮你挑出很久没打开的订阅 ›')}</small>
        </span>
      </Link>
    </aside>
  )
}

export function syncText(a: Account): string {
  if (!a.lastSyncedAt) return tr('等待同步')
  const mins = Math.round((Date.now() - new Date(a.lastSyncedAt).getTime()) / 60_000)
  const ago = mins < 1 ? tr('刚刚') : mins < 60 ? `${mins} 分钟前` : mins < 1440 ? `${Math.round(mins / 60)} 小时前` : `${Math.round(mins / 1440)} 天前`
  return a.backfillDone || a.kind === 'cloudflare' ? tr('{ago}同步', { ago: tx(ago) }) : tr('导入中 · {ago}', { ago: tx(ago) })
}

/** 管理收件台: everything you set up once, in one sheet — mailboxes and their sync, your categories, 订阅清理. */
export function ManageSheet({
  accounts,
  categories,
  museOn,
  onNewCategory,
  onEditCategory,
  onClose,
}: {
  accounts: Account[]
  categories: Category[]
  museOn: boolean
  onNewCategory: () => void
  /** opens the category form for this one: rename, change its sentence, or delete */
  onEditCategory: (c: Category) => void
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="hm-modal" role="dialog" aria-modal="true" aria-label={tr('管理收件台')} onClick={onClose}>
      <div className="hm-modal-card hm-manage" onClick={(e) => e.stopPropagation()}>
        <div className="hm-modal-head">
          <Bee size={32} />
          <span className="hm-modal-title">{tr('管理收件台')}</span>
          <button className="hm-btn" onClick={onClose}>
            {tr('完成')}
          </button>
        </div>
        <div className="hm-manage-body">
          <div className="hm-nav-head">{tr('邮箱')}</div>
          {sortAccounts(accounts).map((a) => (
            <div key={a.id} className="hm-manage-row">
              <BoxBadge account={a} size={28} />
              <span className="hm-manage-text">
                <b>{accountName(a)}</b>
                <small>
                  {a.address} · {syncText(a)}
                </small>
                {a.lastError && <small className="bad">{tr('同步出错：')}{a.lastError}</small>}
              </span>
              <span className={`hm-state${a.lastError ? ' bad' : ''}`}>{a.lastError ? tr('出错') : tr('正常')}</span>
            </div>
          ))}
          {accounts.length === 0 && <p className="hm-sub">{tr('还没有连上的邮箱。')}</p>}

          <div className="hm-nav-head">{tr('分类 · 蜜柚按你的一句话来分')}</div>
          {categories.map((c) => (
            <div key={c.id} className="hm-manage-row">
              <span className="hm-manage-ic">
                <Glyph name="tag" size={15} />
              </span>
              <span className="hm-manage-text">
                <b>{c.name}</b>
                <small>“{c.prompt}”</small>
              </span>
              <button className="hm-btn" onClick={() => onEditCategory(c)}>
                {tr('编辑')}
              </button>
            </div>
          ))}
          {museOn ? (
            <button className="hm-manage-new" onClick={onNewCategory}>
              <Glyph name="plus" size={15} /> {tr('用一句话加分类')}
            </button>
          ) : (
            <p className="hm-sub">{tr('邮件 AI 还没接上，接上后就能用一句话加分类。')}</p>
          )}

          <div className="hm-nav-head">{tr('订阅清理')}</div>
          <div className="hm-manage-row">
            <span className="hm-manage-ic">🧹</span>
            <span className="hm-manage-text">
              <b>{tr('很久没打开的订阅')}</b>
              <small>{tr('蜜柚挑出来，一个个点退订')}</small>
            </span>
            <Link className="hm-btn primary" href="/mail/subscriptions">
              {tr('去看')}
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Phone: the office's own bottom nav (components/live/Live.tsx), with 邮箱 lit. The other tabs open the office there. */
export function OfficeNav({ unread }: { unread?: number }) {
  const P: Record<string, string> = {
    home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z',
    meet: 'M4 6h16v10H9l-5 4z',
    tasks: 'M5 5h14v15H5zM9 10l2 2 4-4M9 16h6',
    mail: 'M4 6.5h16v11H4zM4.5 7l7.5 6 7.5-6',
    team: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5M16 11a2.5 2.5 0 1 0 0-5M17.5 14.5c1.7.4 2.7 1.8 3 4',
  }
  const ic = (n: string) => (
    <span className="ic">
      <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={P[n]} />
      </svg>
    </span>
  )
  const leave = useLeave('mail')
  const go = (e: React.MouseEvent<HTMLAnchorElement>) => leave(e, officeVeil())
  return (
    <nav className="hm-tabs" aria-label={tr('导航')}>
      <Link href="/live" onClick={go}>{ic('home')}{tr('办公室')}</Link>
      <Link href="/live?open=room" onClick={go}>{ic('meet')}{tr('会议室')}</Link>
      <Link href="/live?open=tasks" onClick={go}>{ic('tasks')}{tr('任务')}</Link>
      <Link href="/mail" aria-current="page">
        {ic('mail')}{tr('邮箱')}
        {unread ? <span className="hm-tabs-badge">{unread > 99 ? '99+' : unread}</span> : null}
      </Link>
      <Link href="/live?open=team" onClick={go}>{ic('team')}{tr('团队')}</Link>
    </nav>
  )
}

// ── Resizable panes ───────────────────────────────────
/** Width that the user drags with a handle; remembered per pane. */
export function usePaneWidth(key: string, initial: number, min: number, max: number) {
  const [width, setWidth] = useState(initial)
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(`kero:pane:${key}`))
      if (saved >= min && saved <= max) setWidth(saved)
    } catch {}
  }, [key, min, max])
  const save = useCallback(
    (w: number) => {
      try {
        localStorage.setItem(`kero:pane:${key}`, String(Math.round(w)))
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
