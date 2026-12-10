'use client'

// First-run tour of the office: a spotlight over the real UI (the rest dimmed), a short card with 上一步 / 下一步 /
// 跳过 and "3 / 7", the 团队 list introduces all animals in one step. Shows once per signed-in user on each
// device (localStorage), and again from the "?" in the dock or /live?tour=1.
//
// It must never get in the way: any error inside renders nothing (TourBoundary) and closing it is always one click.
import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { TEAMS, type TeamId } from '@/lib/live/teams'
import { usePush } from '@/components/mail/Chrome'
import { Face, HANDLES, onDuty } from './TeamRail'
import { getLang, t as tr, useLang } from '@/lib/live/i18n'

type Step = {
  /** data-tour="…" of the element(s) to light up (several = one box around all); none = a card in the middle */
  target?: string | string[]
  /** fly the camera to this animal while the step shows */
  team?: TeamId
  emoji: string
  title: string
  body: ReactNode
  /** the push step gets an "开启推送" button */
  push?: boolean
}

// 7 steps (Jason 12-04: 17 was too long; 12-09: + 连接 Claude). The animals are introduced all at once on the 团队 list — no camera
// flight per animal; their details live in their room panels.
const STEPS: Step[] = [
  {
    target: 'rail',
    emoji: '🐾',
    title: '① 团队：谁是谁',
    body: (
      <>
        <p>10 只小动物，每只管一摊事（最多 3 个 agent）。点名单里的头像，打开它的房间。</p>
        <TeamGrid />
      </>
    ),
  },
  {
    target: 'tasks',
    emoji: '📋',
    title: '② 任务',
    body: (
      <>
        <p>办公室里所有的事都在这一个地方：交给动物的任务、各房间等你看的邮件。按 <b>B</b> 也能打开。</p>
        <ul className="lv-tour-list">
          <li><span>❓</span><span><b>等你</b>：各房间等你看的，按动物分好组；邮件看过了点 <b>✓ 看过了</b></span></li>
          <li><span>🛠️</span><span><b>在做 · 排队 · 完成</b>：你交给动物们的事走到哪一步了</span></li>
        </ul>
      </>
    ),
  },
  {
    target: 'mail',
    emoji: '✉️',
    title: '③ 邮箱',
    body: <p>统一收件箱：Gmail / Yahoo 的信都在这，蜜柚帮你分好类。角标是未读数。</p>,
  },
  {
    target: ['meet', 'brand'],
    emoji: '👥',
    title: '④ 开会 · 回到全景',
    body: <p>👥 大家走到会议室集合，再点一下散会（只是动画）。🏠 点左上角的 Kero Office（或按 H），镜头回到整栋楼。</p>,
  },
  {
    emoji: '🔔',
    title: '⑤ 开启推送',
    push: true,
    body: (
      <>
        <p>只有<b>紧急邮件</b>、<b>快到期的作业</b>和<b>每日早报</b>会推送。每台设备开一次：</p>
        <ul className="lv-tour-list">
          <li><span>💻</span><span><b>这台设备</b>：点下面的按钮</span></li>
          <li><span>📱</span><span><b>iPhone</b>：Safari「分享 → 添加到主屏幕」，从主屏幕打开再开</span></li>
        </ul>
      </>
    ),
  },
  {
    target: 'settings',
    emoji: '⚙️',
    title: '⑥ 连接 Claude',
    body: (
      <>
        <p>让小动物跟着你真实的活动起来：Claude 一开工，对应的动物就坐下；等你批准时房间亮「等你」。</p>
        <ul className="lv-tour-list">
          <li><span>⚙️</span><span>点 <b>设置 → 连接 Claude</b>，按提示点「生成连接」再复制一次就好</span></li>
          <li><span>📱</span><span>手机上在 <b>团队</b> 最下面</span></li>
        </ul>
      </>
    ),
  },
  {
    target: 'help',
    emoji: '❓',
    title: '⑦ 想再看一遍',
    body: <p>随时点这个 <b>?</b> 重看这份引导。就这些，开始用吧！</p>,
  },
]

// The same 7 steps in English (设置 → 语言).
const STEPS_EN: Step[] = [
  {
    target: 'rail',
    emoji: '🐾',
    title: '① The team: who is who',
    body: (
      <>
        <p>10 little animals, each looking after one area (up to 3 agents). Tap a face in the list to open its room.</p>
        <TeamGrid />
      </>
    ),
  },
  {
    target: 'tasks',
    emoji: '📋',
    title: '② Tasks',
    body: (
      <>
        <p>Everything in the office is in this one place: tasks you gave the animals and the mail each room wants you to see. <b>B</b> opens it too.</p>
        <ul className="lv-tour-list">
          <li><span>❓</span><span><b>For you</b>: what each room wants you to look at, grouped by animal; tap <b>✓ Seen</b> once you have read the mail</span></li>
          <li><span>🛠️</span><span><b>Doing · Queued · Done</b>: how far the things you handed over have got</span></li>
        </ul>
      </>
    ),
  },
  {
    target: 'mail',
    emoji: '✉️',
    title: '③ Mail',
    body: <p>One inbox for your Gmail and Yahoo mail, sorted by Yuzu. The badge is the unread count.</p>,
  },
  {
    target: ['meet', 'home'],
    emoji: '👥',
    title: '④ Meeting · whole building',
    body: <p>👥 Everyone walks to the meeting room; tap again to send them back (just an animation). 🏠 Takes the camera back to the whole building, as does Kero Office at the top left.</p>,
  },
  {
    emoji: '🔔',
    title: '⑤ Turn on notifications',
    push: true,
    body: (
      <>
        <p>Only <b>urgent mail</b>, <b>assignments due soon</b> and the <b>morning brief</b> are sent. Turn them on once per device:</p>
        <ul className="lv-tour-list">
          <li><span>💻</span><span><b>This device</b>: tap the button below</span></li>
          <li><span>📱</span><span><b>iPhone</b>: in Safari, Share → Add to Home Screen, then open it from the Home Screen and turn them on</span></li>
        </ul>
      </>
    ),
  },
  {
    target: 'settings',
    emoji: '⚙️',
    title: '⑥ Connect Claude',
    body: (
      <>
        <p>Make the animals follow what you really do: when Claude starts working, its animal sits down; when it waits for your approval, the room lights up.</p>
        <ul className="lv-tour-list">
          <li><span>⚙️</span><span>Open <b>Settings → Connect Claude</b>, tap “Create connection” and copy once</span></li>
          <li><span>📱</span><span>On a phone it is at the bottom of <b>Team</b></span></li>
        </ul>
      </>
    ),
  },
  {
    target: 'help',
    emoji: '❓',
    title: '⑦ See this again',
    body: <p>Tap this <b>?</b> any time to see this guide again. That is all, enjoy!</p>,
  },
]
const steps = () => (getLang() === 'en' ? STEPS_EN : STEPS)

export const TOUR_STEPS = STEPS.length
const KEY = 'kero.tour.v1'
const keyFor = (user: string | null) => `${KEY}:${user ?? 'anon'}`

export function tourSeen(user: string | null): boolean {
  try {
    return localStorage.getItem(keyFor(user)) === '1'
  } catch {
    return true // no storage (private mode): don't nag every time
  }
}
function markSeen(user: string | null) {
  try {
    localStorage.setItem(keyFor(user), '1')
  } catch {}
}

type Rect = { x: number; y: number; w: number; h: number }
const PAD = 8

/** Where the lit element is now (animals move, so this runs every frame). */
function measure(step: Step): Rect | null {
  if (!step.target) return null
  const ids = Array.isArray(step.target) ? step.target : [step.target]
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
  for (const id of ids) {
    const el = document.querySelector<HTMLElement>(`[data-tour="${id}"]`)
    if (!el) continue
    const q = el.getBoundingClientRect()
    if (!q.width && !q.height) continue
    l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom)
  }
  if (l === Infinity) return null
  return { x: l - PAD, y: t - PAD, w: r - l + PAD * 2, h: b - t + PAD * 2 }
}

/** Step ①: the ten animals as a tidy 2×5 grid (on duty = in colour, not yet = greyed). */
function TeamGrid() {
  return (
    <>
      <ul className="lv-tour-team">
        {TEAMS.map((t) => {
          const on = onDuty(t.id)
          return (
            <li key={t.id} className={on ? 'on' : 'off'}>
              <Face animal={t.animal} frame={on ? 'idle' : 'sleeping'} size={26} />
              <span>
                <b>{tr(t.char)}</b>
                <small>{tr(HANDLES[t.id])}</small>
              </span>
            </li>
          )
        })}
      </ul>
      <div className="lv-tour-legend">
        <span><i className="on" />{tr('已接上')}</span>
        <span><i />{tr('还没接上')}</span>
      </div>
    </>
  )
}

function PushButton() {
  const { state, click } = usePush()
  const label = tr(
    state === 'on'
      ? '✓ 已开启 · 点一下发测试'
      : state === 'busy'
        ? '处理中…'
        : state === 'install'
          ? '先添加到主屏幕'
          : state === 'desktop'
            ? '桌面版暂时收不到推送 · 怎么办'
          : state === 'denied'
            ? '通知被拒绝了 · 怎么办'
            : state === 'unset'
              ? '服务器还没配推送'
              : state === 'unsupported'
                ? '这个浏览器不支持推送'
                : state === 'loading'
                  ? '检查中…'
                  : '在这台设备开启推送',
  )
  return (
    <button
      className={`lv-tour-push${state === 'on' ? ' on' : ''}`}
      onClick={() => void click()}
      disabled={state === 'busy' || state === 'loading' || state === 'unsupported'}
    >
      {label}
    </button>
  )
}

export function Tour({
  user,
  onTeam,
  onClose,
}: {
  user: string | null
  /** fly the camera to an animal (null = back to the whole building) */
  onTeam: (id: TeamId | null) => void
  onClose: () => void
}) {
  const [i, setI] = useState(0)
  const [rect, setRect] = useState<Rect | null>(null)
  const [vp, setVp] = useState({ w: 1280, h: 800 })
  const cardRef = useRef<HTMLDivElement>(null)
  const [cardH, setCardH] = useState(200)
  useLang()
  const STEPS = steps()
  const step = STEPS[i]
  const last = i === STEPS.length - 1

  const close = useCallback(() => {
    markSeen(user)
    onTeam(null)
    onClose()
  }, [user, onTeam, onClose])

  // camera
  useEffect(() => {
    onTeam(step.team ?? null)
  }, [step, onTeam])

  // follow the lit element every frame (the camera is moving, the tags follow the animals)
  useEffect(() => {
    let raf = 0
    let prev = '-' // never a real key, so the first frame always sets the rect (null too)
    const tick = () => {
      const r = measure(step)
      const k = r ? `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}` : ''
      if (k !== prev) {
        prev = k
        setRect(r)
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [step])

  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    on()
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])

  useLayoutEffect(() => {
    if (cardRef.current) setCardH(cardRef.current.offsetHeight)
  }, [i, vp.w])

  // keyboard: ← → Enter Esc
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowRight' || e.key === 'Enter') (last ? close() : setI((n) => n + 1))
      else if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1))
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [close, last])

  // card: phone = bottom sheet; desktop = under the lit element (or over it if there is no room), else centred
  const phone = vp.w <= 820
  const CARD_W = Math.min(380, vp.w - 24)
  let style: React.CSSProperties
  if (phone) style = { left: 12, right: 12, bottom: 'calc(12px + env(safe-area-inset-bottom))' }
  else if (!rect) style = { left: (vp.w - CARD_W) / 2, top: Math.max(16, (vp.h - cardH) / 2), width: CARD_W }
  else if (rect.x < vp.w * 0.3 && rect.x + rect.w + 16 + CARD_W < vp.w - 12) {
    // something in the left column (the 团队 list): the card goes to its right
    const top = Math.min(Math.max(12, rect.y + rect.h / 2 - cardH / 2), vp.h - cardH - 12)
    style = { left: rect.x + rect.w + 16, top, width: CARD_W }
  } else {
    const left = Math.min(Math.max(12, rect.x + rect.w / 2 - CARD_W / 2), vp.w - CARD_W - 12)
    const below = rect.y + rect.h + 14
    const top = below + cardH < vp.h - 12 ? below : Math.max(12, rect.y - cardH - 14)
    style = { left, top, width: CARD_W }
  }

  return (
    <div className="lv-tour" role="dialog" aria-modal="true" aria-label={`${tr('新手引导')} ${i + 1} / ${STEPS.length}：${step.title}`}>
      {/* the dim layer is one big shadow around the lit hole; clicks on it do nothing (only the card's buttons move on) */}
      <div className="lv-tour-catch" onClick={(e) => e.stopPropagation()} />
      <div
        className={`lv-tour-hole${rect ? '' : ' none'}${step.target === 'rail' ? ' round' : ''}`}
        style={rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : undefined}
        aria-hidden="true"
      />
      <div ref={cardRef} className={`lv-tour-card${phone ? ' sheet' : ''}`} style={style} key={i}>
        <div className="lv-tour-head">
          <span className="lv-tour-emoji" aria-hidden="true">
            {step.emoji}
          </span>
          <h2>{step.title}</h2>
          <button className="lv-tour-skip" onClick={close}>
            {tr('跳过')}
          </button>
        </div>
        <div className="lv-tour-body">{step.body}</div>
        {step.push && <PushButton />}
        <div className="lv-tour-foot">
          <span className="lv-tour-dots" aria-hidden="true">
            {STEPS.map((_, n) => (
              <i key={n} className={n === i ? 'on' : n < i ? 'done' : ''} />
            ))}
          </span>
          <span className="lv-tour-count">
            {i + 1} / {STEPS.length}
          </span>
          <span style={{ flex: 1 }} />
          {i > 0 && (
            <button className="lv-tour-btn" onClick={() => setI(i - 1)}>
              {tr('上一步')}
            </button>
          )}
          <button className="lv-tour-btn primary" onClick={() => (last ? close() : setI(i + 1))} autoFocus>
            {last ? tr('开始用吧') : tr('下一步')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Renders nothing if the tour throws: the office keeps working. */
export class TourBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(err: unknown) {
    console.warn('[tour] hidden after an error', err)
    this.props.onError()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}
