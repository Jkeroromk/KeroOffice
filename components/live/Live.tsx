'use client'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ANIMAL_EMOJI, SCENE_TEAMS, TEAMS, inScene, type LiveData, type LiveEvent, type LiveItem, type LiveNote, type LiveTeam, type TeamId } from '@/lib/live/teams'
import { KeroMark } from '@/components/mail/Chrome'
import { createWorld, daypartOf, type Daypart, type World } from './world'
import { createPaintedWorld } from './painted'
import { createBakedWorld } from './baked'
import { MAIL_VEIL, useLeave } from './leave'
import { MailDrawer } from './MailDrawer'
import { TaskBox } from './TaskBox'
import { ReadAll, TasksPanel } from './TasksPanel'
import { ROOFTOP } from './scenes/rooftop'
import { Tour, TourBoundary, tourSeen } from './Tour'
import { Face, TeamRail, onDuty } from './TeamRail'
import { MeetingRoom } from './MeetingRoom'
import { SettingsPanel } from './SettingsPanel'
import { useUser } from '@clerk/nextjs'
import { getLang, initLang, t, t as tr, tx, useLang } from '@/lib/live/i18n'

// Kero Office Live: the village view of Kero OS. The 3D scene (world.ts) draws the
// rooms and animals; this component draws everything on top: name tags,
// speech bubbles, the "!" for things waiting on Jason, and the room panel.

const WEATHER: Record<string, [string, string]> = {
  sunny: ['☀️', '晴'],
  cloudy: ['⛅', '多云'],
  rain: ['🌧️', '下雨'],
  storm: ['⛈️', '雷雨'],
}
const STATE_TEXT: Record<string, string> = { working: '干活中', idle: '待命', sleeping: '打盹', planned: '还没上班', alert: '等你' }

// The office scene outlives the page for a while: going to the mail page and back keeps it (no reload, no
// fade-in from scratch). It stops drawing while away and is thrown out after KEEP_MS or if the GPU drops it.
const KEEP_MS = 10 * 60_000
let kept: { world: World; host: HTMLDivElement; which: string; timer: number } | null = null
function keepWorld(world: World, host: HTMLDivElement, which: string) {
  host.remove()
  if (!world.pause) return world.dispose() // only the baked roof can pause
  if (kept) {
    window.clearTimeout(kept.timer)
    kept.world.dispose()
  }
  world.pause(true)
  world.onPick(() => {})
  world.onFrame(() => {})
  const drop = () => {
    if (kept?.world !== world) return
    window.clearTimeout(kept.timer)
    kept = null
    world.dispose()
  }
  host.querySelector('canvas')?.addEventListener('webglcontextlost', drop, { once: true })
  kept = { world, host, which, timer: window.setTimeout(drop, KEEP_MS) }
}

const KIND_TEXT: Record<LiveEvent['kind'], string> = { start: '开始', done: '完成', blocked: '卡住', error: '出错', needs_you: '等你', handoff: '转交' }
const charOf = (id?: TeamId) => t(TEAMS.find((x) => x.id === id)?.char ?? '')

/** How many lines 动态 and 最近 show in the room panel; the rest live on the room's 全部记录 page (Jason 12-09:
 *  "小窗口这边太多让人有点眼花缭乱"). */
const PEEK = 3

/** One line of 动态. `full`: on the 全部记录 page the text wraps instead of being cut. */
function FeedRow({ e }: { e: LiveEvent }) {
  useLang()
  return (
    <li data-kind={e.kind} title={`${t(KIND_TEXT[e.kind])} · ${[e.project, e.thread, tx(e.text)].filter(Boolean).join(' · ')}`}>
      <span className="dot" />
      <span>
        {e.project || e.thread ? <b className="lv-feed-src">{[e.project, e.thread].filter(Boolean).join(' · ')}</b> : null}
        {e.kind === 'handoff' ? (e.to ? `→ ${charOf(e.to)} · ` : e.from ? t('{who} 转来 · ', { who: charOf(e.from) }) : '') : ''}
        {tx(e.text)}
      </span>
      <time dateTime={e.iso}>{tx(e.at)}</time>
    </li>
  )
}

/** A section title with a quiet 「全部 ›」 on the right that opens the room's 全部记录 page. */
function SecHead({ title, onAll }: { title: string; onAll?: () => void }) {
  return (
    <h3 className="lv-h3row">
      <span>{t(title)}</span>
      {onAll && (
        <button className="lv-all" onClick={onAll}>
          {t('全部 ›')}
        </button>
      )}
    </h3>
  )
}

/** 动态: only what this animal really did (lib/live/activity.ts), newest first, one quiet card like the agent list.
 *  This is how to tell an animal at its desk from one actually working. Only the newest 3 here. */
function Feed({ feed, onAll }: { feed: LiveEvent[]; onAll: () => void }) {
  return (
    <section className="lv-sec-feed">
      <SecHead title="动态" onAll={feed.length ? onAll : undefined} />
      {feed.length ? (
        <ul className="lv-agents lv-feed">
          {feed.slice(0, PEEK).map((e, i) => (
            <FeedRow key={`${e.iso}-${i}`} e={e} />
          ))}
        </ul>
      ) : (
        <p className="lv-feed-empty">{t('这两天还没真正动过手')}</p>
      )}
    </section>
  )
}

type OpenFn = (e: { preventDefault(): void }, href?: string) => void

function ItemList({ items, onOpen }: { items: LiveItem[]; onOpen: OpenFn }) {
  return (
    <ul className="lv-list small">
      {items.map((p, i) => (
        <li key={i}>
          {p.href ? (
            <Link href={p.href} onClick={(e) => onOpen(e, p.href)} {...(p.href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}>
              <span className="t">{p.title}</span>
              <span className="s">{[p.sub, p.at].filter(Boolean).join(' · ')}</span>
            </Link>
          ) : (
            <div>
              <span className="t">{p.title}</span>
              <span className="s">{p.at}</span>
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}

const dayKey = (iso: string) => new Date(iso).toLocaleDateString('zh-CN')
function dayTitle(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const yest = new Date(Date.now() - 86_400_000)
  if (d.toDateString() === today.toDateString()) return t('今天')
  if (d.toDateString() === yest.toDateString()) return t('昨天')
  return d.toLocaleDateString(getLang() === 'en' ? 'en-US' : 'zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' })
}

export type HistTab = 'feed' | 'recent'

/**
 * A room's 全部记录: everything it did in the last two weeks (动态, by day) and its whole 最近 list. The one place to
 * look back; the room panel only peeks at the newest 3 of each.
 */
function History({ team, tab, onTab, recent, onOpen }: { team: TeamId; tab: HistTab; onTab: (t: HistTab) => void; recent: LiveItem[]; onOpen: OpenFn }) {
  useLang()
  const [feed, setFeed] = useState<LiveEvent[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let off = false
    setFeed(null)
    setFailed(false)
    fetch(`/api/live/history?team=${team}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j: { feed: LiveEvent[] }) => !off && setFeed(j.feed ?? []))
      .catch(() => !off && setFailed(true))
    return () => {
      off = true
    }
  }, [team])
  const days = useMemo(() => {
    const out: { key: string; title: string; rows: LiveEvent[] }[] = []
    for (const e of feed ?? []) {
      const k = dayKey(e.iso)
      if (out[out.length - 1]?.key !== k) out.push({ key: k, title: dayTitle(e.iso), rows: [] })
      out[out.length - 1].rows.push(e)
    }
    return out
  }, [feed])
  return (
    <div className="lv-hist">
      {recent.length > 0 && (
        <div className="lv-hist-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'feed'} className={tab === 'feed' ? 'on' : ''} onClick={() => onTab('feed')}>
            {t('动态')}{feed ? ` · ${feed.length}` : ''}
          </button>
          <button role="tab" aria-selected={tab === 'recent'} className={tab === 'recent' ? 'on' : ''} onClick={() => onTab('recent')}>
            {t('最近')} · {recent.length}
          </button>
        </div>
      )}
      {tab === 'recent' && recent.length ? (
        <ItemList items={recent} onOpen={onOpen} />
      ) : failed ? (
        <p className="lv-feed-empty">{t('没读到，稍后再试。')}</p>
      ) : !feed ? (
        <p className="lv-feed-empty">{t('读取中…')}</p>
      ) : !feed.length ? (
        <p className="lv-feed-empty">{t('这两周还没真正动过手')}</p>
      ) : (
        <>
          {days.map((d) => (
            <section key={d.key} className="lv-hist-day">
              <h3>
                {d.title} <small>{t('{n} 条', { n: d.rows.length })}</small>
              </h3>
              <ul className="lv-agents lv-feed full">
                {d.rows.map((e, i) => (
                  <FeedRow key={`${e.iso}-${i}`} e={e} />
                ))}
              </ul>
            </section>
          ))}
          <p className="lv-hist-foot">{t('只留最近两周')}</p>
        </>
      )}
    </div>
  )
}

type AgentRow = { id: string; name: string; state: string; line: string }
const AGENT_ORDER: Record<string, number> = { alert: 0, working: 1, idle: 2, sleeping: 3, planned: 4 }
const AGENTS_SHOWN = 3

/** The room's agents as one compact card: a row each (dot · name · one line), busy ones first, the rest folded
 *  behind "还有 N 个" (Jason 12-04: six big boxes were too much). The dot says the state; only the unusual states
 *  are spelled out. */
function AgentList({ agents }: { agents: AgentRow[] }) {
  useLang()
  const [all, setAll] = useState(false)
  const rows = [...agents].sort((a, b) => (AGENT_ORDER[a.state] ?? 9) - (AGENT_ORDER[b.state] ?? 9))
  const shown = all ? rows : rows.slice(0, AGENTS_SHOWN)
  const working = agents.filter((a) => a.state === 'working').length
  return (
    <section className="lv-sec-agents">
      <h3>
        {t('住在这里的 agent')} <small className="lv-agents-count">{working ? t('{n} 个在干活 · ', { n: working }) : ''}{t('共 {n} 个', { n: agents.length })}</small>
      </h3>
      <ul className="lv-agents">
        {shown.map((a) => (
          <li key={a.id} data-state={a.state} title={`${tx(a.name)} · ${t(STATE_TEXT[a.state] ?? '')} · ${tx(a.line)}`}>
            <span className="dot" />
            <b>{tx(a.name)}</b>
            <span>{a.state === 'idle' ? tx(a.line) : `${t(STATE_TEXT[a.state] ?? '')} · ${tx(a.line)}`}</span>
          </li>
        ))}
      </ul>
      {rows.length > AGENTS_SHOWN && (
        <button className="lv-agents-more" onClick={() => setAll((v) => !v)}>
          {all ? t('收起 ▴') : t('还有 {n} 个 ▾', { n: rows.length - AGENTS_SHOWN })}
        </button>
      )}
    </section>
  )
}

const DAYPART_TEXT: Record<Daypart, string> = { dawn: '清晨', day: '白天', dusk: '傍晚', night: '夜里' }

const ICONS: Record<string, string> = {
  bell: 'M12 3a5 5 0 0 0-5 5v3.2c0 .8-.3 1.6-.8 2.2L5 15h14l-1.2-1.6a3.6 3.6 0 0 1-.8-2.2V8a5 5 0 0 0-5-5zM9.8 18a2.3 2.3 0 0 0 4.4 0',
  mail: 'M4 6.5h16v11H4zM4.5 7l7.5 6 7.5-6',
  revenue: 'M4 19.5h16M6.5 16v-4M11 16V8M15.5 16v-6M20 4.5l-4.5 4-3-2.5L8 9.5',
  home: 'M4 11 12 4.5l8 6.5M6.5 9.5V19h11V9.5M10 19v-4.5h4V19',
  tasks: 'M9 4.5h6v3H9zM7 6H5.5v14h13V6H17M8.5 12l2 2 4-4M8.5 17h7',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.4 9.2a2.7 2.7 0 0 1 5.2 1c0 1.8-2.6 2.3-2.6 3.8M12 17.2h.01',
  team: 'M12 13.5c-2.5 0-4.5 1.6-4.5 4 0 1.1.9 2 2 2h5c1.1 0 2-.9 2-2 0-2.4-2-4-4.5-4zM6 9.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM10 7a1.8 1.8 0 1 0 0-3.6A1.8 1.8 0 0 0 10 7zM14 7a1.8 1.8 0 1 0 0-3.6A1.8 1.8 0 0 0 14 7zM18 9.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  meet: 'M8.5 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM15.5 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3.5 19c0-3 2.2-5 5-5s5 2 5 5M10.5 19c0-3 2.2-5 5-5s5 2 5 5',
}

function Ico({ name }: { name: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  )
}

export default function Live() {
  const lang = useLang()
  useEffect(() => initLang(), [])
  const stageRef = useRef<HTMLDivElement>(null)
  // the side panels are at least as wide as the row of buttons above them, so their edges line up (Jason 12-09)
  const dockRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const dock = dockRef.current
    const root = dock?.closest<HTMLElement>('.lv')
    if (!dock || !root || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => root.style.setProperty('--dock-w', `${Math.round(dock.getBoundingClientRect().width)}px`))
    ro.observe(dock)
    return () => ro.disconnect()
  }, [])
  const leave = useLeave('live')
  const toMail = (e: React.MouseEvent<HTMLAnchorElement>) => leave(e, MAIL_VEIL)
  const worldRef = useRef<World | null>(null)
  const tagRefs = useRef<Partial<Record<TeamId, HTMLDivElement | null>>>({})
  const [data, setData] = useState<LiveData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sceneState, setSceneState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [selected, setSelected] = useState<TeamId | null>(null)
  // the room's 全部记录 page, shown in place of its panel; any other room (or closing) leaves it
  const [hist, setHist] = useState<HistTab | null>(null)
  useEffect(() => setHist(null), [selected])
  // the 任务 panel (TasksPanel.tsx, every task in the office)
  const [tasksOpen, setTasksOpen] = useState(false)
  const openTasks = () => {
    setSelected(null)
    setRoom(false)
    setTeamsOpen(false)
    setSettingsOpen(false)
    setTasksOpen(true)
  }
  const openRoom = () => {
    setSelected(null)
    setTasksOpen(false)
    setTeamsOpen(false)
    setSettingsOpen(false)
    setRoom(true)
    worldRef.current?.focus(null)
  }
  const goOffice = () => {
    setSelected(null)
    setTasksOpen(false)
    setRoom(false)
    setTeamsOpen(false)
    setSettingsOpen(false)
    worldRef.current?.home()
  }
  const pickTeam = (id: TeamId) => {
    setTasksOpen(false)
    setTeamsOpen(false)
    setSettingsOpen(false)
    setSelected(id)
    worldRef.current?.focus(inScene(id) ? id : null)
  }
  // an email opened in place (a drawer) instead of jumping to /mail
  const [mailId, setMailId] = useState<string | null>(null)
  // first-run tour (Tour.tsx): once per signed-in user on this device, again from the "?" in the dock or ?tour=1
  const { user, isLoaded: userLoaded } = useUser()
  const [tour, setTour] = useState(false)
  const [tourTeam, setTourTeam] = useState<TeamId | null>(null)
  const tourAsked = useRef(false)
  const startTour = useCallback(() => {
    setSelected(null)
    setTasksOpen(false)
    setMailId(null)
    setTour(true)
  }, [])
  const tourCamera = useCallback((id: TeamId | null) => {
    setTourTeam(id)
    if (id && inScene(id)) worldRef.current?.focus(id)
    else worldRef.current?.home()
  }, [])
  const endTour = useCallback(() => {
    setTour(false)
    setTourTeam(null)
  }, [])
  useEffect(() => {
    if (tourAsked.current || sceneState === 'loading' || !userLoaded) return
    tourAsked.current = true
    try {
      const q = new URLSearchParams(window.location.search)
      if (q.get('tour') === '1') return startTour()
      // opened from a push or a Stream Deck key: they came for something, show the tour another time
      if (q.has('team') || q.has('open')) return
      if (!tourSeen(user?.id ?? null)) startTour()
    } catch {}
  }, [sceneState, userLoaded, user, startTour])
  // animals working on a task Jason just handed over (they go and sit at their desk)
  const [busy, setBusy] = useState<Partial<Record<TeamId, boolean>>>({})
  const openMail = (e: { preventDefault(): void }, href?: string) => {
    const m = href?.match(/^\/mail\?m=([^&]+)/)
    if (!m) return
    e.preventDefault()
    setMailId(m[1])
  }
  // 会议室 (MeetingRoom.tsx): the group chat. While it is open everyone walks into the meeting room in the office.
  const [room, setRoom] = useState(false)
  // 团队 (phone nav): every animal in one list
  const [teamsOpen, setTeamsOpen] = useState(false)
  // 设置 (SettingsPanel.tsx): connect Claude; ?settings opens it straight away (onboarding, screenshots)
  const [settingsOpen, setSettingsOpen] = useState(false)
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('settings')) setSettingsOpen(true)
  }, [])
  const openSettings = () => {
    setSelected(null)
    setTasksOpen(false)
    setRoom(false)
    setTeamsOpen(false)
    setSettingsOpen(true)
  }
  const [now, setNow] = useState(() => new Date())
  // ?daypart=night (or dawn / dusk / day) previews another time of day, e.g. for screenshots
  const [daypartOverride, setDaypartOverride] = useState<Daypart | null>(null)
  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get('daypart')
    if (d === 'dawn' || d === 'day' || d === 'dusk' || d === 'night') setDaypartOverride(d)
    // ?daypart=cycle: a preview that walks through morning, dusk and night every few seconds
    if (d !== 'cycle') return
    const order: Daypart[] = ['day', 'dusk', 'night']
    let i = 0
    setDaypartOverride(order[0])
    const id = window.setInterval(() => setDaypartOverride(order[++i % order.length]), 9000)
    return () => window.clearInterval(id)
  }, [])
  const daypart = daypartOverride ?? daypartOf(now)

  // ── Keyboard shortcuts ──
  // B 任务 · 1–9, 0 the rooms in TEAMS order · M meeting · H home · Esc closes the top panel.
  // Never while typing, with a modifier held, during the tour, or over the mail drawer (it has its own Esc).
  const keyState = useRef({ tasksOpen, selected, tour, mailId, room, hist })
  keyState.current = { tasksOpen, selected, tour, mailId, room, hist }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.repeat) return
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      const st = keyState.current
      if (st.tour || st.mailId) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const closeAll = () => {
        setTasksOpen(false)
        setSelected(null)
      }
      if (k === 'Escape') {
        if (st.tasksOpen) setTasksOpen(false)
        else if (st.selected && st.hist) setHist(null)
        else if (st.selected) setSelected(null)
        else if (st.room) setRoom(false)
        else return
      } else if (k === 'b') {
        const on = !st.tasksOpen
        closeAll()
        if (on) setTasksOpen(true)
      } else if (k === 'm') {
        closeAll()
        setRoom((v) => !v)
        worldRef.current?.focus(null)
      } else if (k === 'h') {
        closeAll()
        worldRef.current?.home()
      } else if (/^[0-9]$/.test(k)) {
        const team = TEAMS[k === '0' ? 9 : Number(k) - 1]
        if (!team) return
        closeAll()
        setSelected(team.id)
        worldRef.current?.focus(inScene(team.id) ? team.id : null)
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ?open=room|tasks|team: the mail page's bottom nav (components/mail/Chrome.tsx OfficeNav) lands on that tab
  useEffect(() => {
    const open = new URLSearchParams(window.location.search).get('open')
    if (open === 'room') setRoom(true)
    else if (open === 'tasks') setTasksOpen(true)
    else if (open === 'team') setTeamsOpen(true)
  }, [])

  // ── Scene ──
  useEffect(() => {
    let disposed = false
    let world: World | null = null
    const el = stageRef.current
    if (!el) return
    // default: the painted rooftop (illustration + live 3D animals); ?scene=3d for the all-3D office
    // default: the Blender rooftop as a real 3D mesh with baked light; ?scene=flat for the pre-rendered picture,
    // ?scene=painted for the illustration, ?scene=3d for the first all-3D office
    const q = new URLSearchParams(window.location.search)
    const which = q.get('scene') ?? 'baked'
    // start in the current time of day (or ?daypart=), so the roof never opens in the afternoon and fades over
    const dp = q.get('daypart')
    const start: Daypart = dp === 'dawn' || dp === 'day' || dp === 'dusk' || dp === 'night' ? dp : daypartOf()
    // back from the mail page: the same scene, as it was (animals where they were, camera where it was)
    const reuse = kept?.which === which ? kept : null
    if (reuse) {
      window.clearTimeout(reuse.timer)
      kept = null
    }
    const host = reuse?.host ?? Object.assign(document.createElement('div'), { className: 'lv-host' })
    el.appendChild(host)
    ;(reuse
      ? Promise.resolve(reuse.world)
      : which === '3d'
        ? createWorld(host, SCENE_TEAMS)
        : which === 'painted'
          ? createPaintedWorld(host, SCENE_TEAMS, ROOFTOP)
          : createBakedWorld(host, SCENE_TEAMS, which !== 'flat', start)
    )
      .then((w) => {
        if (disposed) return w === reuse?.world ? undefined : keepWorld(w, host, which) // a kept one went back already
        world = w
        worldRef.current = w
        w.pause?.(false)
        w.onPick((id) => {
          setSelected(id)
          if (id) {
                    setTasksOpen(false)
          }
        })
        // ?team=dev opens that animal right away (the Stream Deck keys link here)
        const team = new URLSearchParams(window.location.search).get('team')
        if (team && TEAMS.some((t) => t.id === team)) setSelected(team as TeamId)
        w.onFrame((anchors) => {
          // read every size first, then write: no layout thrash
          const items = SCENE_TEAMS.map((t) => {
            const el = tagRefs.current[t.id]
            const a = anchors[t.id]
            return el && a ? { el, a, w: el.offsetWidth, h: el.offsetHeight } : null
          }).filter((x): x is NonNullable<typeof x> => !!x)
          // front-most (lowest on screen) keeps its spot; tags behind it slide up until nothing overlaps
          items.sort((p, q) => q.a.y - p.a.y)
          const placed: { l: number; r: number; t: number; b: number }[] = []
          const GAP = 6
          for (const it of items) {
            let y = it.a.y
            if (it.a.visible) {
              for (let n = 0; n < 8; n++) {
                const l = it.a.x - it.w / 2
                const r = it.a.x + it.w / 2
                const hit = placed.find((p) => l < p.r + GAP && r > p.l - GAP && y - it.h < p.b + GAP && y > p.t - GAP)
                if (!hit) break
                y = hit.t - GAP
              }
              placed.push({ l: it.a.x - it.w / 2, r: it.a.x + it.w / 2, t: y - it.h, b: y })
            }
            it.el.style.transform = `translate(${it.a.x}px, ${y}px) translate(-50%, -100%)`
            it.el.style.opacity = it.a.visible ? '1' : '0'
          }
        })
        setSceneState('ready')
      })
      .catch((err) => {
        console.error('[live] scene failed', err)
        if (!disposed) setSceneState('failed')
      })
    return () => {
      disposed = true
      // unmounted before the scene was handed over (React dev mounts twice): a kept scene goes straight back
      if (world ?? reuse) keepWorld((world ?? reuse?.world) as World, host, which)
      worldRef.current = null
    }
  }, [])

  // ── Data ──
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/live', { cache: 'no-store' })
      if (r.status === 401) {
        // Signed in, but not as Kero Office's owner (e.g. a preview deploy's Clerk dev
        // instance): show the village without live data.
        setError('这个账号看不到 Kero Office 的数据，只显示办公室的样子')
        return
      }
      if (!r.ok) throw new Error(String(r.status))
      setData(await r.json())
      setError(null)
    } catch {
      setError('暂时连不上 Kero Office，稍后自动重试')
    }
  }, [])
  useEffect(() => {
    load()
    const t = setInterval(load, 30_000)
    const tick = setInterval(() => setNow(new Date()), 30_000)
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(t)
      clearInterval(tick)
      window.removeEventListener('focus', onFocus)
    }
  }, [load])

  // ── Push state into the scene ──
  useEffect(() => {
    const w = worldRef.current
    if (!w || !data) return
    const moods: Partial<Record<TeamId, LiveTeam['state']>> = {}
    for (const t of data.teams) moods[t.id] = busy[t.id] ? 'working' : t.pending.length ? 'alert' : t.state
    w.setMoods(moods)
    w.setWeather(data.weather)
  }, [data, sceneState, busy])
  const meeting = room || !!data?.meeting
  useEffect(() => {
    worldRef.current?.setMeeting(meeting)
  }, [meeting, sceneState])
  useEffect(() => {
    worldRef.current?.setDaypart(daypart)
  }, [daypart, sceneState])
  useEffect(() => {
    // Android's status bar (and the browser bar) takes the office's own colour instead of the app's black
    const color = { dawn: '#9cc6ee', day: '#9cc6ee', dusk: '#5a4f92', night: '#10153a' }[daypart] // the top of the sky (baked.ts SKY)
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
    const before = metas.map((m) => m.content)
    metas.forEach((m) => (m.content = color))
    return () => metas.forEach((m, i) => (m.content = before[i]))
  }, [daypart])
  useEffect(() => {
    // animals not in the 3D office yet (task 029) just open their panel over the whole building
    worldRef.current?.focus(selected && inScene(selected) ? selected : null)
  }, [selected])

  const byId = useMemo(() => new Map((data?.teams ?? []).map((t) => [t.id, t])), [data])
  const waiting = (data?.teams ?? []).reduce((n, t) => n + t.pending.length, 0)
  const sel = selected ? TEAMS.find((t) => t.id === selected) : null
  const unread = Number(byId.get('mail')?.stats.find((x) => x.label === '未读')?.value ?? 0)
  const selLive = selected ? byId.get(selected) : undefined

  return (
    <div className="lv" data-daypart={daypart} data-weather={data?.weather ?? 'sunny'}>
      <div className="lv-sky" aria-hidden="true" />
      <div className="lv-stage" ref={stageRef} />

      {/* name tags + speech bubbles, positioned every frame by world.onFrame */}
      <div className="lv-tags" aria-hidden={sceneState !== 'ready'}>
        {SCENE_TEAMS.map((t) => {
          const live = byId.get(t.id)
          const alert = !!live && (live.pending.length > 0 || live.state === 'alert')
          const sleepy = live?.state === 'sleeping' || live?.state === 'planned'
          // the overview only shows the bouncing dots over someone who is really on a job right now
          const typing = !!busy[t.id] || !!live?.active
          return (
            <div
              key={t.id}
              ref={(el) => {
                tagRefs.current[t.id] = el
              }}
              className={`lv-tag${selected === t.id || tourTeam === t.id ? ' on' : ' mini'}${typing ? ' typing' : ''}${selected && selected !== t.id ? ' dim' : ''}`}
              data-tour={`team-${t.id}`}
              style={{ ['--accent' as string]: t.colors.accent }}
            >
              <button className="lv-bubble" onClick={() => setSelected(t.id)} title={`${tr(t.char)} · ${tr(t.name)}：${tx(live?.bubble)}`}>
                {alert && <span className="lv-bang">!</span>}
                {sleepy && !alert && <span className="lv-zz">z z</span>}
                <span className="lv-dots" aria-hidden="true"><i /><i /><i /></span>
                <span className="lv-bubble-text">{busy[t.id] ? tr('收到！正在办…') : tx(live?.bubble) || '…'}</span>
              </button>
              <span className="lv-name">
                {tr(t.char)} · {tr(t.name)}
              </span>
            </div>
          )
        })}
      </div>

      {tour && (
        <TourBoundary onError={endTour}>
          <Tour user={user?.id ?? null} onTeam={tourCamera} onClose={endTour} />
        </TourBoundary>
      )}

      {mailId && <MailDrawer id={mailId} onClose={() => setMailId(null)} onChanged={() => void load()} />}

      <header className="lv-top">
        <button className="lv-brand" data-tour="brand" onClick={() => { setSelected(null); setTasksOpen(false); worldRef.current?.home() }} aria-label={t('回到办公室全景')}>
          <KeroMark size={30} />
          <span>Kero Office</span>
        </button>
        <div className="lv-clock" data-tour="clock" title={tx(data?.weatherWhy)}>
          <span className="lv-clock-ico" aria-hidden="true">{WEATHER[data?.weather ?? 'sunny'][0]}</span>
          <span className="lv-clock-text">
            <b>{now.toLocaleTimeString(lang === 'en' ? 'en-US' : 'zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}</b>
            <small>
              {now.toLocaleDateString(lang === 'en' ? 'en-US' : 'zh-CN', { month: lang === 'en' ? 'short' : 'numeric', day: 'numeric', weekday: 'short' })} · {t(WEATHER[data?.weather ?? 'sunny'][1])} · {t(DAYPART_TEXT[daypart])}
            </small>
          </span>
        </div>
        <span style={{ flex: 1 }} />
        {/* one pill per place, icon + name (Jason 12-09: the row of bare round icons read as clutter). 回到全景 is the
            Kero Office mark on the left (and H), so it has no second button here. */}
        <nav className="lv-dock" ref={dockRef} aria-label={t('快捷')}>
          <button className={`lv-pill${tasksOpen ? ' on' : ''}`} data-tour="tasks" onClick={() => (tasksOpen ? setTasksOpen(false) : openTasks())} aria-label={waiting ? t('任务（{n} 件等你看看）（B）', { n: waiting }) : t('任务（B）')} title={t('任务（B）')}>
            <Ico name="tasks" />
            <span>{t('任务')}</span>
            {waiting > 0 && <span className="lv-dot" aria-hidden="true" />}
          </button>
          <Link className="lv-pill" data-tour="mail" href="/mail" onClick={toMail} aria-label={t('邮箱（{n} 封未读）', { n: unread })} title={t('邮箱')}>
            <Ico name="mail" />
            <span>{t('邮箱')}</span>
            {unread > 0 && <span className="lv-badge soft">{unread > 99 ? '99+' : unread}</span>}
          </Link>
          <button
            className={`lv-pill${room ? ' on' : ''}`}
            data-tour="meet"
            onClick={() => (room ? setRoom(false) : openRoom())}
            aria-pressed={room}
            aria-label={room ? t('离开会议室') : t('会议室：大家的群聊')}
            title={room ? t('离开会议室（M）') : t('会议室（M）')}
          >
            <Ico name="meet" />
            <span>{t('会议室')}</span>
          </button>
          <Link className="lv-pill" href="/revenue" aria-label={t('收入看板')} title={t('收入看板')}>
            <Ico name="revenue" />
            <span>{t('收入')}</span>
          </Link>
          <span className="lv-dock-sep" aria-hidden="true" />
          <button className={`lv-pill icon${settingsOpen ? ' on' : ''}`} data-tour="settings" onClick={() => (settingsOpen ? setSettingsOpen(false) : openSettings())} aria-label={t('设置：连接 Claude')} title={t('设置')}>
            <Ico name="gear" />
          </button>
          <button className="lv-pill icon lv-help" data-tour="help" onClick={startTour} aria-label={t('重新看引导')} title={t('重新看引导')}>
            <Ico name="help" />
          </button>
        </nav>
        {/* the meeting room has its own row of faces: no second list beside it (Jason 12-06) */}
        {!(room && !sel && !tasksOpen) && (
        <TeamRail
          live={byId}
          busy={busy}
          selected={selected ?? tourTeam}
          onPick={(id) => {
                    setTasksOpen(false)
            setSelected(id)
            worldRef.current?.focus(inScene(id) ? id : null)
          }}
        />
        )}
      </header>

      {sceneState === 'loading' && <div className="lv-center">{t('办公室加载中…')}</div>}
      {sceneState === 'failed' && <div className="lv-center">{t('3D 场景加载失败了。检查网络后刷新一下试试。')}</div>}
      {error && <div className="lv-toast">{t(error)}</div>}

      {settingsOpen && !sel && !tasksOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}

      {tasksOpen && !sel && (
        <TasksPanel
          data={data}
          onClose={() => setTasksOpen(false)}
          onOpenTeam={(id) => {
            setTasksOpen(false)
            setSelected(id)
            worldRef.current?.focus(inScene(id) ? id : null)
          }}
          onCleared={() => void load()}
          onOpenHref={(href) => {
            const m = href.match(/^\/mail\?m=([^&]+)/)
            if (m) setMailId(decodeURIComponent(m[1]))
            else if (href.startsWith('http')) window.open(href, '_blank', 'noopener,noreferrer')
            else window.location.href = href
          }}
        />
      )}

      {room && !sel && !tasksOpen && !teamsOpen && (
        <MeetingRoom
          data={data}
          onClose={() => setRoom(false)}
          // the animal's room opens over the chat; closing it comes back here
          onOpenTeam={(id) => {
            setSelected(id)
            worldRef.current?.focus(inScene(id) ? id : null)
          }}
          onOpenHref={(href) => {
            const m = href.match(/^\/mail\?m=([^&]+)/)
            if (m) setMailId(decodeURIComponent(m[1]))
            else if (href.startsWith('http')) window.open(href, '_blank', 'noopener,noreferrer')
            else window.location.href = href
          }}
          onBusy={(id, b) => setBusy((x) => ({ ...x, [id]: b }))}
          onChanged={() => void load()}
        />
      )}

      {teamsOpen && !sel && (
        <aside className="lv-panel lv-teams" aria-label={t('团队')}>
          <div className="lv-panel-head">
            <span className="lv-avatar">🐾</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2>{t('团队')}</h2>
              <p>{t('{n} 只在上班 · 共 {all} 只', { n: TEAMS.filter((x) => onDuty(x.id)).length, all: TEAMS.length })}</p>
            </div>
            <button className="lv-x" onClick={() => setTeamsOpen(false)} aria-label={t('关闭')}>
              ✕
            </button>
          </div>
          <ul className="lv-teams-list">
            {TEAMS.map((t) => {
              const l = byId.get(t.id)
              const alert = !!l && (l.pending.length > 0 || l.state === 'alert')
              const frame = busy[t.id] || l?.state === 'working' ? 'working' : alert ? 'waiting' : !onDuty(t.id) || l?.state === 'sleeping' ? 'sleeping' : 'idle'
              return (
                <li key={t.id}>
                  <button className={onDuty(t.id) ? '' : 'off'} onClick={() => pickTeam(t.id)} style={{ ['--accent' as string]: t.colors.accent }}>
                    <Face animal={t.animal} frame={frame} size={40} />
                    <span className="tx">
                      <b>
                        {tr(t.char)} <small>{tr(t.name)}</small>
                      </b>
                      <span>{onDuty(t.id) ? tx(l?.bubble) : tr('还没上岗')}</span>
                    </span>
                    {alert && <i className="lv-rail-bang">!</i>}
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="lv-teams-more">
            <Link href="/revenue">📈 {t('收入看板')}</Link>
            <button onClick={openSettings}>⚙️ {t('设置 · 连接 Claude')}</button>
            <button onClick={() => { setTeamsOpen(false); startTour() }}>❓ {t('重新看引导')}</button>
          </div>
        </aside>
      )}

      {/* phone: a card above the nav when someone in the meeting room is waiting on Jason */}
      {!room && !sel && !tasksOpen && !teamsOpen && !tour && waiting > 0 && (
        <button className="lv-peek" onClick={openRoom}>
          <Face animal="fox" frame="waiting" size={36} />
          <span className="tx">
            <b>{t('小橘在会议室等你')}</b>
            <span>{t('{n} 件要你拍板', { n: waiting })}</span>
          </span>
          <span className="go">{t('去会议室')}</span>
        </button>
      )}

      {/* phone: game-style bottom nav (hidden on desktop, where the dock and the 团队 list do this) */}
      <nav className="lv-nav" aria-label={t('导航')}>
        <button className={!room && !sel && !tasksOpen && !teamsOpen ? 'on' : ''} onClick={goOffice}>
          <span className="ic"><Ico name="home" /></span>{t('办公室')}
        </button>
        <button className={room && !sel && !tasksOpen && !teamsOpen ? 'on' : ''} onClick={() => (room && !sel && !tasksOpen ? setRoom(false) : openRoom())}>
          <span className="ic"><Ico name="meet" /></span>{t('会议室')}
          {waiting > 0 && <span className="lv-nav-badge">{waiting > 9 ? '9+' : waiting}</span>}
        </button>
        <button className={tasksOpen && !sel ? 'on' : ''} onClick={() => (tasksOpen ? setTasksOpen(false) : openTasks())}>
          <span className="ic"><Ico name="tasks" /></span>{t('任务')}
        </button>
        <Link href="/mail" onClick={toMail}>
          <span className="ic"><Ico name="mail" /></span>{t('邮箱')}
          {unread > 0 && <span className="lv-nav-badge soft">{unread > 99 ? '99+' : unread}</span>}
        </Link>
        <button className={teamsOpen || !!sel ? 'on' : ''} onClick={() => { setSelected(null); setTasksOpen(false); setRoom(false); setSettingsOpen(false); setTeamsOpen((v) => !v) }}>
          <span className="ic"><Ico name="team" /></span>{t('团队')}
        </button>
      </nav>

      {sel && hist && (
        <aside className="lv-panel lv-panel-hist" style={{ ['--accent' as string]: sel.colors.accent }} aria-label={t('{name} 全部记录', { name: t(sel.name) })}>
          <div className="lv-panel-head">
            <button className="lv-x lv-back" onClick={() => setHist(null)} aria-label={t('返回')}>
              ‹
            </button>
            <span className="lv-avatar">{ANIMAL_EMOJI[sel.animal]}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2>{t('{name} · 全部记录', { name: t(sel.name) })}</h2>
              <p>{t('{who} 这两周做过的事', { who: t(sel.char) })}</p>
            </div>
            <button className="lv-x" onClick={() => setSelected(null)} aria-label={t('关闭')}>
              ✕
            </button>
          </div>
          <History team={sel.id} tab={hist} onTab={setHist} recent={selLive?.recent ?? []} onOpen={openMail} />
        </aside>
      )}

      {sel && !hist && (
        <aside className="lv-panel" style={{ ['--accent' as string]: sel.colors.accent }} aria-label={t('{name} 房间', { name: t(sel.name) })}>
          <div className="lv-panel-head">
            <span className="lv-avatar">{ANIMAL_EMOJI[sel.animal]}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2>{t(sel.name)}</h2>
              <p>
                {t(sel.char)} · {t(STATE_TEXT[busy[sel.id] ? 'working' : selLive?.pending.length ? 'alert' : selLive?.state ?? 'idle'])}
              </p>
            </div>
            <button className="lv-x" onClick={() => setSelected(null)} aria-label={t('关闭')}>
              ✕
            </button>
          </div>

          {!!selLive?.stats.length && (
            <div className="lv-stats">
              {selLive.stats.map((s) => (
                <div key={s.label} className="lv-stat">
                  <b>{s.value}</b>
                  <span>{tx(s.label)}</span>
                </div>
              ))}
            </div>
          )}

          {sel.id === 'mail' && (
            <Link href="/mail" className="lv-cta" onClick={toMail}>
              {t('打开收件台 →')}
            </Link>
          )}

          {sel.id === 'boss' && data?.brief && (
            <section className="lv-brief">
              <h3>☀️ {t('今日早报')}</h3>
              <div className="lv-brief-card">
                <b>{data.brief.push}</b>
                {data.brief.text && <p>{data.brief.text}</p>}
              </div>
            </section>
          )}

          <TaskBox key={sel.id} team={sel} engine={!!data?.engine} onBusy={(b) => setBusy((m) => ({ ...m, [sel.id]: b }))} onChanged={() => void load()} />

          {!!selLive?.pending.length && (
            <section className="lv-sec-pending">
              <h3 className="lv-h3row">
                <span>❗ {t('等你处理')}</span>
                <ReadAll items={selLive.pending} onDone={() => void load()} {...(sel.id === 'money' ? { label: selLive.pending.length > 1 ? t('✓ 都交了') : t('✓ 交了') } : {})} />
              </h3>
              <ul className="lv-list">
                {selLive.pending.map((p, i) => (
                  <li key={i}>
                    {p.href ? (
                      <Link href={p.href} onClick={(e) => openMail(e, p.href)} {...(p.href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}>
                        <span className="t">{p.title}</span>
                        <span className="s">
                          {p.sub}
                          {p.at ? ` · ${p.at}` : ''}
                        </span>
                      </Link>
                    ) : (
                      <div>
                        <span className="t">{p.title}</span>
                        <span className="s">{p.at}</span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!!selLive?.notebook?.length && <Notebook notes={selLive.notebook} onOpen={openMail} onDone={() => void load()} />}

          <Feed feed={selLive?.feed ?? []} onAll={() => setHist('feed')} />

          <AgentList
            key={`agents-${sel.id}`}
            agents={selLive?.agents ?? sel.agents.map((a) => ({ id: a.id, name: a.name, state: a.live ? 'idle' : 'planned', line: a.does }))}
          />

          {!!selLive?.recent.length && (
            <section className="lv-sec-recent">
              <SecHead title="最近" onAll={selLive.recent.length > PEEK ? () => setHist('recent') : undefined} />
              <ItemList items={selLive.recent.slice(0, PEEK)} onOpen={openMail} />
            </section>
          )}
        </aside>
      )}
    </div>
  )
}

/**
 * 栗子's notebook (lib/money/notebook.ts): what is coming up and not already in 等你处理, soonest first. A bill has a
 * small 「交了」: it marks its mail 已处理 (the same switch as 「处理完」 in the mailbox), and the line drops out.
 */
function Notebook({ notes, onOpen, onDone }: { notes: LiveNote[]; onOpen: (e: { preventDefault(): void }, href?: string) => void; onDone: () => void }) {
  useLang()
  const [busy, setBusy] = useState<string | null>(null)
  const paid = async (id: string) => {
    setBusy(id)
    try {
      const r = await fetch('/api/mail/messages/bulk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [id], patch: { read: true, done: true } }) })
      if (!r.ok) throw new Error(String(r.status))
      onDone()
    } catch {
      alert(t('没标上，稍后再试。'))
    } finally {
      setBusy(null)
    }
  }
  return (
    <section className="lv-sec-notebook">
      <h3>📒 {t('栗子记着')}</h3>
      <ul className="lv-list lv-note-list">
        {notes.map((n) => (
          <li key={n.mailId} className={n.kind}>
            <Link href={n.href} onClick={(e) => onOpen(e, n.href)}>
              <span className="t">{n.title}</span>
              <span className="s">{n.sub}</span>
            </Link>
            {n.kind === 'pay' && (
              <button className="lv-readall" onClick={() => void paid(n.mailId)} disabled={busy === n.mailId} title={t('交过了：这封账单标成已处理')}>
                {busy === n.mailId ? '…' : t('交了')}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
