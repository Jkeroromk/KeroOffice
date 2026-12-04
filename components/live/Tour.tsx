'use client'

// First-run tour of the office: a spotlight over the real UI (the rest dimmed), a short card with 上一步 / 下一步 /
// 跳过 and "3 / 17", and the camera flying to each animal's room on its step. Shows once per signed-in user on each
// device (localStorage), and again from the "?" in the dock or /live?tour=1.
//
// It must never get in the way: any error inside renders nothing (TourBoundary) and closing it is always one click.
import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { TEAMS, type TeamId } from '@/lib/live/teams'
import { usePush } from '@/components/mail/Chrome'

type Step = {
  /** data-tour="…" of the element to light up; none = a card in the middle */
  target?: string
  /** fly the camera to this animal while the step shows (its name tag is the target) */
  team?: TeamId
  emoji: string
  title: string
  body: ReactNode
  /** the push step gets an "开启推送" button */
  push?: boolean
}

const TEAM_STEPS: Record<TeamId, { emoji: string; body: ReactNode }> = {
  mail: {
    emoji: '🐝',
    body: (
      <>
        管邮件，<b>已接上</b>：给新邮件打标签、写摘要，起草回复（你点批准才会发），找出不再看的订阅，每天早上把早报推给你。
      </>
    ),
  },
  dev: {
    emoji: '🦫',
    body: (
      <>
        阿木就是<b>家里电脑上的 Claude Code</b>（Kero-Bridge runner），<b>已接上</b>：气泡是它正在做的步骤，房间里有「打开任务板」。夜间 pipeline 汇总、Repo 健康还没接上。
      </>
    ),
  },
  school: {
    emoji: '🦉',
    body: (
      <>
        <b>还没接上</b> Canvas：以后盯作业 DDL、整理课件、写进日历。现在只数带「学校」标签的邮件，也能回答这些邮件里的问题。
      </>
    ),
  },
  lock: {
    emoji: '🐸',
    body: (
      <>
        Kero Lock 这个 app。crash、AI 成本、App Store 评论、收入都<b>还没接上</b>；现在只数「Lock 用户 / Apple 审核」的邮件。
      </>
    ),
  },
  home: {
    emoji: '🐶',
    body: (
      <>
        <b>还没接上</b>：以后看 NAS 健康、Home Assistant 设备、豆豆的疫苗和驱虫提醒。现在它主要在打盹。
      </>
    ),
  },
  money: {
    emoji: '🐿️',
    body: (
      <>
        账单到期提醒、车保养都<b>还没接上</b>；现在只数「账单」标签的邮件，可以问它最近的扣款。
      </>
    ),
  },
}
// the order the camera visits them: the two that really work first
const TEAM_ORDER: TeamId[] = ['mail', 'dev', 'school', 'lock', 'home', 'money']

const STEPS: Step[] = [
  {
    emoji: '👋',
    title: '欢迎来到 Kero Office',
    body: (
      <>
        楼顶上住着 6 只小动物，每只管你生活里的一摊事。花 1 分钟带你走一遍每个按钮和每只动物，随时可以「跳过」。
      </>
    ),
  },
  {
    target: 'brand',
    emoji: '🏢',
    title: 'Kero Office',
    body: <>点这里随时回到办公室全景，同时关掉打开的面板。</>,
  },
  {
    target: 'clock',
    emoji: '⛅',
    title: '时间和天气',
    body: (
      <>
        天空跟着真实时间变。天气 = 办公室的健康：☀️ 一切正常，⛅ 有 5 件以上等你，🌧️ 25 件以上，⛈️ 邮箱同步出错了。鼠标停在上面能看到原因。
      </>
    ),
  },
  {
    target: 'tasks',
    emoji: '📋',
    title: '任务板（Kero-Bridge）',
    body: (
      <>
        家里 Claude Code 的任务：❓等你决定、▶在跑、🧭总管处理中、⛔卡住、排队、完成。等你决定的直接在这里回复；总管处理中的不用管；⏸ 暂停 = 做完手上这个就不接新任务；「线索」页是今天的线索。角标 = 等你决定的数量。
      </>
    ),
  },
  {
    target: 'todo',
    emoji: '🔔',
    title: '等你处理',
    body: <>所有房间里等你处理的事（主要是要回的邮件），按房间排好。角标是总数。</>,
  },
  {
    target: 'meet',
    emoji: '👥',
    title: '开会',
    body: <>大家都走到会议室集合，再点一下散会。现在只是动画，不会影响任何工作。</>,
  },
  {
    target: 'mail',
    emoji: '✉️',
    title: '邮箱',
    body: <>统一收件箱：Gmail / Yahoo 的信都在这，蜜柚帮你分好类。角标是未读数。</>,
  },
  {
    target: 'home',
    emoji: '🏠',
    title: '回到全景',
    body: <>镜头回到整栋楼，和左上角的 Kero Office 一样。</>,
  },
  {
    target: 'rail',
    emoji: '🐾',
    title: '团队：谁是谁',
    body: (
      <>
        这里是团队名单：每只动物管什么、<b>现在在干嘛</b>，灰色的是还没上岗。点一行（或直接点楼里的动物 / 气泡）镜头就飞过去，打开它的房间：数字、等你处理的事，还能<b>交给它一件事</b>，它会读自己房间的邮件来回答。下面挨个认识。
      </>
    ),
  },
  ...TEAM_ORDER.map((id): Step => {
    const t = TEAMS.find((x) => x.id === id)!
    return { team: id, target: `rail-${id}`, emoji: TEAM_STEPS[id].emoji, title: `${t.char} · ${t.name}`, body: TEAM_STEPS[id].body }
  }),
  {
    emoji: '🔔',
    title: '通知只走 Office 推送',
    push: true,
    body: (
      <>
        只有任务等你决定时，还有每日早报，才从 Kero Office 推送（卡住、做完先交给总管，GitHub issue 不再推）。在这台设备上开一次；<b>手机上也要开一次</b>：iPhone 先在 Safari 里「分享 → 添加到主屏幕」，从主屏幕打开再开推送。
      </>
    ),
  },
  {
    emoji: '🖥️',
    title: '桌面上的小帮手（可选）',
    body: (
      <>
        <b>悬浮球</b>：桌面一角显示家里 Claude Code 在干嘛，能暂停 / 给它留言。<b>Stream Deck</b>：一个键一只动物，按下直接打开它的房间。以后想再看这份引导，点右上角的 <b>?</b>。
      </>
    ),
  },
]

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
  const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`)
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (!r.width && !r.height) return null
  if (step.target.startsWith('team-')) {
    // the name tag sits over the animal: light up the tag and the animal under it
    const w = Math.max(r.width, 150)
    const below = Math.min(170, window.innerHeight * 0.22)
    return { x: r.left + r.width / 2 - w / 2 - PAD, y: r.top - PAD, w: w + PAD * 2, h: r.height + below + PAD * 2 }
  }
  return { x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 }
}

function PushButton() {
  const { state, click } = usePush()
  const label =
    state === 'on'
      ? '✓ 已开启 · 点一下发测试'
      : state === 'busy'
        ? '处理中…'
        : state === 'install'
          ? '先添加到主屏幕'
          : state === 'denied'
            ? '通知被拒绝了 · 怎么办'
            : state === 'unset'
              ? '服务器还没配推送'
              : state === 'unsupported'
                ? '这个浏览器不支持推送'
                : state === 'loading'
                  ? '检查中…'
                  : '在这台设备开启推送'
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
    <div className="lv-tour" role="dialog" aria-modal="true" aria-label={`新手引导 ${i + 1} / ${STEPS.length}：${step.title}`}>
      {/* the dim layer is one big shadow around the lit hole; clicks on it do nothing (only the card's buttons move on) */}
      <div className="lv-tour-catch" onClick={(e) => e.stopPropagation()} />
      <div
        className={`lv-tour-hole${rect ? '' : ' none'}${step.target?.startsWith('team-') || step.target?.startsWith('rail') ? ' round' : ''}`}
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
            跳过
          </button>
        </div>
        <p>{step.body}</p>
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
              上一步
            </button>
          )}
          <button className="lv-tour-btn primary" onClick={() => (last ? close() : setI(i + 1))} autoFocus>
            {last ? '开始用吧' : i === 0 ? '带我看看' : '下一步'}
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
