'use client'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { KeroMark } from '@/components/mail/Chrome'

// "Add Kero Office to your Home Screen": a small card on the phone (login page and office) that says how,
// for the browser it is in. Android Chrome / Edge / Samsung get a real Install button
// (beforeinstallprompt); iPhone / iPad Safari and the other iOS browsers get the Share → Add to Home
// Screen steps; WeChat, QQ, Weibo and other in-app browsers can't add to the Home Screen at all, so
// they are told to open the page in a real browser first.
// Never shown inside the installed app, the Windows desktop app, or on a computer. "以后再说" hides it
// for two weeks.

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

const KEY_LATER = 'kero:install-hint:later'
const KEY_INSTALLED = 'kero:install-hint:installed'
const LATER_MS = 14 * 86_400_000

// Chrome fires beforeinstallprompt early, often before React mounts: keep it from the first moment.
let deferred: BIP | null = null
const listeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as BIP
    listeners.forEach((f) => f())
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    try {
      localStorage.setItem(KEY_INSTALLED, '1')
    } catch {}
    listeners.forEach((f) => f())
  })
}

type Kind = 'prompt' | 'ios-safari' | 'ios-other' | 'in-app' | 'android-menu'

function standalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  )
}

function detect(): Kind | null {
  const ua = navigator.userAgent
  if (standalone()) return null
  if ((window as { chrome?: { webview?: unknown } }).chrome?.webview) return null // Kero Office for Windows
  // iPadOS Safari says "Macintosh"; a Mac has no touch screen
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  const android = /Android/.test(ua)
  if (!ios && !android) return null
  if (/MicroMessenger|QQ\/|MQQBrowser.*QQ|Weibo|DingTalk|Lark|Feishu|AlipayClient|FBAN|FBAV|Instagram|Line\/|BytedanceWebview|aweme|XiaoHongShu/i.test(ua))
    return 'in-app'
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser|DuckDuckGo/.test(ua) ? 'ios-other' : 'ios-safari'
  return deferred ? 'prompt' : 'android-menu'
}

function snoozed(): boolean {
  try {
    if (localStorage.getItem(KEY_INSTALLED) === '1') return true
    const t = Number(localStorage.getItem(KEY_LATER) || 0)
    return Date.now() - t < LATER_MS
  } catch {
    return false
  }
}

function ShareIcon() {
  return (
    <svg className="ih-share" viewBox="0 0 20 24" width="14" height="17" aria-label="分享">
      <path d="M10 2v13M5.5 6.5 10 2l4.5 4.5M6 10H3.5v11.5h13V10H14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export default function InstallHint() {
  const path = usePathname() ?? ''
  const onPage = path.startsWith('/login') || path === '/live'
  const [kind, setKind] = useState<Kind | null>(null)
  const [open, setOpen] = useState(false)
  const [tourOn, setTourOn] = useState(false)

  useEffect(() => {
    if (!onPage) return
    const update = () => setKind(snoozed() ? null : detect())
    update()
    listeners.add(update)
    // after the launch splash, and not in the middle of the first-run tour
    const t = window.setTimeout(() => setOpen(true), path === '/live' ? 4000 : 1800)
    const poll = window.setInterval(() => setTourOn(!!document.querySelector('.lv-tour')), 800)
    return () => {
      listeners.delete(update)
      window.clearTimeout(t)
      window.clearInterval(poll)
    }
  }, [onPage, path])

  if (!onPage || !kind || !open || tourOn) return null

  const later = () => {
    try {
      localStorage.setItem(KEY_LATER, String(Date.now()))
    } catch {}
    setKind(null)
  }
  const install = async () => {
    const d = deferred
    if (!d) return
    deferred = null
    await d.prompt().catch(() => {})
    const r = await d.userChoice.catch(() => null)
    if (r?.outcome === 'accepted') {
      try {
        localStorage.setItem(KEY_INSTALLED, '1')
      } catch {}
    }
    setKind(snoozed() ? null : detect())
  }

  return (
    <div className="ih" role="dialog" aria-label="把 Kero Office 添加到主屏幕">
      <div className="ih-card">
        <div className="ih-head">
          <span className="ih-icon">
            <KeroMark size={30} />
          </span>
          <div>
            <b>把 Kero Office 放到桌面</b>
            <span>像 App 一样全屏打开，还能收推送</span>
          </div>
        </div>
        {kind === 'prompt' && <p>一键安装，桌面上就会出现青蛙图标。</p>}
        {kind === 'ios-safari' && (
          <ol>
            <li>
              点 Safari 的「分享」<ShareIcon />（在底部；iOS 26 先点右下角「···」）
            </li>
            <li>往下滑，选「添加到主屏幕」</li>
            <li>从桌面的青蛙图标打开，再登录一次就好</li>
          </ol>
        )}
        {kind === 'ios-other' && (
          <ol>
            <li>
              点地址栏旁边的「分享」<ShareIcon />
            </li>
            <li>选「添加到主屏幕」（没有的话，用 Safari 打开这页再加）</li>
            <li>从桌面的青蛙图标打开，再登录一次就好</li>
          </ol>
        )}
        {kind === 'android-menu' && (
          <ol>
            <li>点浏览器右上角的「⋮」菜单</li>
            <li>选「添加到主屏幕」或「安装应用」</li>
          </ol>
        )}
        {kind === 'in-app' && (
          <ol>
            <li>微信 / QQ 等 App 里没法添加到桌面</li>
            <li>点右上角「···」，选「在浏览器打开」（iPhone 用 Safari）</li>
            <li>在浏览器里再按提示添加</li>
          </ol>
        )}
        <div className="ih-actions">
          <button type="button" className="ih-later" onClick={later}>
            以后再说
          </button>
          {kind === 'prompt' ? (
            <button type="button" className="ih-go" onClick={install}>
              安装
            </button>
          ) : (
            <button type="button" className="ih-go" onClick={later}>
              知道了
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
