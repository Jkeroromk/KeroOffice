'use client'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ANIMAL_EMOJI, SCENE_TEAMS, TEAMS, inScene, type LiveData, type LiveTeam, type TeamId } from '@/lib/live/teams'
import { KeroMark } from '@/components/mail/Chrome'
import { createWorld, daypartOf, type Daypart, type World } from './world'
import { createPaintedWorld } from './painted'
import { createBakedWorld } from './baked'
import { MailDrawer } from './MailDrawer'
import { TaskBox } from './TaskBox'
import { BridgePanel, asksJason, fetchBridge, type BridgeView } from './BridgePanel'
import { ROOFTOP } from './scenes/rooftop'
import { Tour, TourBoundary, tourSeen } from './Tour'
import { TeamRail } from './TeamRail'
import { TaskBoard } from './TaskBoard'
import { useUser } from '@clerk/nextjs'

// Hive Live: the village view of Kero OS. The 3D scene (world.ts) draws the
// rooms and animals; this component draws everything on top: name tags,
// speech bubbles, the "!" for things waiting on Jason, and the room panel.

const WEATHER: Record<string, [string, string]> = {
  sunny: ['☀️', '晴'],
  cloudy: ['⛅', '多云'],
  rain: ['🌧️', '下雨'],
  storm: ['⛈️', '雷雨'],
}
const STATE_TEXT: Record<string, string> = { working: '干活中', idle: '待命', sleeping: '打盹', planned: '还没上班', alert: '等你' }
/** The mail id behind a pending item (lib/live/data.ts mailItem: href /mail?m=<id>); other items have none. */
const mailIdOf = (href?: string) => (href?.startsWith('/mail?m=') ? decodeURIComponent(href.slice('/mail?m='.length)) : null)

/** 一键已读 (Jason 12-04): marks the listed mails read and moves them out of 需要处理 (label 已处理, still in the
 *  mailbox — the same as 「处理完」 on one mail), so the 等你处理 list clears in one click. Non-mail items stay. */
function ReadAll({ items, onDone, label = '✓ 全部已读' }: { items: { href?: string }[]; onDone: () => void; label?: string }) {
  const [busy, setBusy] = useState(false)
  const ids = items.map((p) => mailIdOf(p.href)).filter((x): x is string => !!x)
  if (!ids.length) return null
  const go = async () => {
    setBusy(true)
    try {
      const r = await fetch('/api/mail/messages/bulk', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids, patch: { read: true, done: true } }),
      })
      if (!r.ok) throw new Error(String(r.status))
      onDone()
    } catch {
      alert('没标上，稍后再试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <button className="lv-readall" onClick={() => void go()} disabled={busy} title="标成已读，移出「等你处理」（邮箱「已处理」里还能找到）">
      {busy ? '处理中…' : label}
    </button>
  )
}

type AgentRow = { id: string; name: string; state: string; line: string }
const AGENT_ORDER: Record<string, number> = { alert: 0, working: 1, idle: 2, sleeping: 3, planned: 4 }
const AGENTS_SHOWN = 3

/** The room's agents as one compact card: a row each (dot · name · one line), busy ones first, the rest folded
 *  behind "还有 N 个" (Jason 12-04: six big boxes were too much). The dot says the state; only the unusual states
 *  are spelled out. */
function AgentList({ agents }: { agents: AgentRow[] }) {
  const [all, setAll] = useState(false)
  const rows = [...agents].sort((a, b) => (AGENT_ORDER[a.state] ?? 9) - (AGENT_ORDER[b.state] ?? 9))
  const shown = all ? rows : rows.slice(0, AGENTS_SHOWN)
  const working = agents.filter((a) => a.state === 'working').length
  return (
    <section>
      <h3>
        住在这里的 agent <small className="lv-agents-count">{working ? `${working} 个在干活 · ` : ''}共 {agents.length} 个</small>
      </h3>
      <ul className="lv-agents">
        {shown.map((a) => (
          <li key={a.id} data-state={a.state} title={`${a.name} · ${STATE_TEXT[a.state] ?? ''} · ${a.line}`}>
            <span className="dot" />
            <b>{a.name}</b>
            <span>{a.state === 'idle' ? a.line : `${STATE_TEXT[a.state] ?? ''} · ${a.line}`}</span>
          </li>
        ))}
      </ul>
      {rows.length > AGENTS_SHOWN && (
        <button className="lv-agents-more" onClick={() => setAll((v) => !v)}>
          {all ? '收起 ▴' : `还有 ${rows.length - AGENTS_SHOWN} 个 ▾`}
        </button>
      )}
    </section>
  )
}

const DAYPART_TEXT: Record<Daypart, string> = { dawn: '清晨', day: '白天', dusk: '傍晚', night: '夜里' }

const ICONS: Record<string, string> = {
  bell: 'M12 3a5 5 0 0 0-5 5v3.2c0 .8-.3 1.6-.8 2.2L5 15h14l-1.2-1.6a3.6 3.6 0 0 1-.8-2.2V8a5 5 0 0 0-5-5zM9.8 18a2.3 2.3 0 0 0 4.4 0',
  mail: 'M4 6.5h16v11H4zM4.5 7l7.5 6 7.5-6',
  home: 'M4 11 12 4.5l8 6.5M6.5 9.5V19h11V9.5M10 19v-4.5h4V19',
  tasks: 'M9 4.5h6v3H9zM7 6H5.5v14h13V6H17M8.5 12l2 2 4-4M8.5 17h7',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.4 9.2a2.7 2.7 0 0 1 5.2 1c0 1.8-2.6 2.3-2.6 3.8M12 17.2h.01',
  board: 'M4 5h16v14H4zM9.3 5v14M14.7 5v14M5.8 8.5h2M11 8.5h2M16.2 8.5h2M5.8 11.5h2M16.2 11.5h2',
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
  const stageRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<World | null>(null)
  const tagRefs = useRef<Partial<Record<TeamId, HTMLDivElement | null>>>({})
  const [data, setData] = useState<LiveData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sceneState, setSceneState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [selected, setSelected] = useState<TeamId | null>(null)
  const [todo, setTodo] = useState(false)
  // 任务看板 (TaskBoard.tsx): an overlay over everything else, B or the dock
  const [board, setBoard] = useState(false)
  // the Kero-Bridge 任务 panel: '' = the list, 'leads', or a task id to open (?bridge=025 from a push)
  const [bridge, setBridge] = useState<string | null>(null)
  const [bview, setBview] = useState<BridgeView | null>(null)
  const loadBridge = useCallback(async () => {
    try {
      const v = await fetchBridge()
      if (v) setBview(v)
    } catch {}
  }, [])
  const openBridge = (focus = '') => {
    setSelected(null)
    setTodo(false)
    setBridge(focus)
    void loadBridge()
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
    setTodo(false)
    setBridge(null)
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
      if (q.has('bridge') || q.has('team')) return
      if (!tourSeen(user?.id ?? null)) startTour()
    } catch {}
  }, [sceneState, userLoaded, user, startTour])
  // animals working on a task Jason just handed over (they go and sit at their desk)
  const [busy, setBusy] = useState<Partial<Record<TeamId, boolean>>>({})
  const openMail = (e: { preventDefault(): void }, href?: string) => {
    // 小橘 / 波波 link to the task board: open it here instead of reloading the page
    const b = href?.match(/^\/live\?bridge=(\d{3,4}|leads)$/)
    if (b) {
      e.preventDefault()
      openBridge(b[1])
      return
    }
    const m = href?.match(/^\/mail\?m=([^&]+)/)
    if (!m) return
    e.preventDefault()
    setMailId(m[1])
  }
  // meeting: manual toggle in the dock, or the API says one is on (calendar, later)
  const [meetManual, setMeetManual] = useState(false)
  const [now, setNow] = useState(() => new Date())
  // ?daypart=night (or dawn / dusk / day) previews another time of day, e.g. for screenshots
  const [daypartOverride, setDaypartOverride] = useState<Daypart | null>(null)
  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get('daypart')
    if (d === 'dawn' || d === 'day' || d === 'dusk' || d === 'night') setDaypartOverride(d)
    // ?daypart=cycle: a preview that walks through morning, dusk and night every few seconds
    const b = new URLSearchParams(window.location.search).get('bridge')
    if (b !== null && /^(\d{3,4}|leads|)$/.test(b)) setBridge(b)
    if (d !== 'cycle') return
    const order: Daypart[] = ['day', 'dusk', 'night']
    let i = 0
    setDaypartOverride(order[0])
    const id = window.setInterval(() => setDaypartOverride(order[++i % order.length]), 9000)
    return () => window.clearInterval(id)
  }, [])
  const daypart = daypartOverride ?? daypartOf(now)

  // ── Keyboard shortcuts (shown at the bottom of the board) ──
  // B board · T 等你处理 · R Kero-Bridge · 1–9, 0 the rooms in TEAMS order · M meeting · H home · Esc closes the top panel.
  // Never while typing, with a modifier held, during the tour, or over the mail drawer (it has its own Esc).
  const keyState = useRef({ board, bridge, todo, selected, tour, mailId })
  keyState.current = { board, bridge, todo, selected, tour, mailId }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.repeat) return
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      const st = keyState.current
      if (st.tour || st.mailId) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const closeAll = () => {
        setBoard(false)
        setBridge(null)
        setTodo(false)
        setSelected(null)
      }
      if (k === 'Escape') {
        if (st.board) setBoard(false)
        else if (st.bridge !== null) setBridge(null)
        else if (st.todo) setTodo(false)
        else if (st.selected) setSelected(null)
        else return
      } else if (k === 'b') {
        const on = !st.board
        closeAll()
        setBoard(on)
        if (on) void loadBridge()
      } else if (k === 't') {
        const on = !st.todo
        closeAll()
        setTodo(on)
      } else if (k === 'r') {
        const on = st.bridge === null
        closeAll()
        if (on) {
          setBridge('')
          void loadBridge()
        }
      } else if (k === 'm') {
        setMeetManual((v) => !v)
        closeAll()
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
  }, [loadBridge])

  // ── Scene ──
  useEffect(() => {
    let disposed = false
    let world: World | null = null
    const el = stageRef.current
    if (!el) return
    // default: the painted rooftop (illustration + live 3D animals); ?scene=3d for the all-3D office
    // default: the Blender rooftop as a real 3D mesh with baked light; ?scene=flat for the pre-rendered picture,
    // ?scene=painted for the illustration, ?scene=3d for the first all-3D office
    const which = new URLSearchParams(window.location.search).get('scene')
    ;(which === '3d' ? createWorld(el, SCENE_TEAMS) : which === 'painted' ? createPaintedWorld(el, SCENE_TEAMS, ROOFTOP) : createBakedWorld(el, SCENE_TEAMS, which !== 'flat'))
      .then((w) => {
        if (disposed) return w.dispose()
        world = w
        worldRef.current = w
        w.onPick((id) => {
          setSelected(id)
          if (id) {
            setTodo(false)
            setBridge(null)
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
      world?.dispose()
      worldRef.current = null
    }
  }, [])

  // ── Data ──
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/live', { cache: 'no-store' })
      if (r.status === 401) {
        // Signed in, but not as Hive's owner (e.g. a preview deploy's Clerk dev
        // instance): show the village without live data.
        setError('这个账号看不到 Kero Office 的数据，只显示办公室的样子')
        return
      }
      if (!r.ok) throw new Error(String(r.status))
      setData(await r.json())
      setError(null)
      void loadBridge()
    } catch {
      setError('暂时连不上 Kero Office，稍后自动重试')
    }
  }, [loadBridge])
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
  const meeting = meetManual || !!data?.meeting
  useEffect(() => {
    worldRef.current?.setMeeting(meeting)
  }, [meeting, sceneState])
  useEffect(() => {
    worldRef.current?.setDaypart(daypart)
  }, [daypart, sceneState])
  useEffect(() => {
    // animals not in the 3D office yet (task 029) just open their panel over the whole building
    worldRef.current?.focus(selected && inScene(selected) ? selected : null)
  }, [selected])

  const byId = useMemo(() => new Map((data?.teams ?? []).map((t) => [t.id, t])), [data])
  const waiting = (data?.teams ?? []).reduce((n, t) => n + t.pending.length, 0)
  const sel = selected ? TEAMS.find((t) => t.id === selected) : null
  const unread = Number(byId.get('mail')?.stats.find((x) => x.label === '未读')?.value ?? 0)
  const selLive = selected ? byId.get(selected) : undefined
  // only what Jason has to answer himself: needs_manager / blocked go to the manager (Kero-Bridge task 028)
  const asks = asksJason(bview?.snapshot?.tasks ?? [])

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
          return (
            <div
              key={t.id}
              ref={(el) => {
                tagRefs.current[t.id] = el
              }}
              className={`lv-tag${selected === t.id || tourTeam === t.id ? ' on' : ' mini'}${selected && selected !== t.id ? ' dim' : ''}`}
              data-tour={`team-${t.id}`}
              style={{ ['--accent' as string]: t.colors.accent }}
            >
              <button className="lv-bubble" onClick={() => setSelected(t.id)} title={`${t.char} · ${t.name}：${live?.bubble ?? ''}`}>
                {alert && <span className="lv-bang">!</span>}
                {sleepy && !alert && <span className="lv-zz">z z</span>}
                <span className="lv-dots" aria-hidden="true"><i /><i /><i /></span>
                <span className="lv-bubble-text">{busy[t.id] ? '收到！正在办…' : live?.bubble ?? '…'}</span>
              </button>
              <span className="lv-name">
                {t.char} · {t.name}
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
        <button className="lv-brand" data-tour="brand" onClick={() => { setSelected(null); setTodo(false); setBridge(null); worldRef.current?.home() }} aria-label="回到办公室全景">
          <KeroMark size={30} />
          <span>Kero Office</span>
        </button>
        <div className="lv-clock" data-tour="clock" title={data?.weatherWhy}>
          <span className="lv-clock-ico" aria-hidden="true">{WEATHER[data?.weather ?? 'sunny'][0]}</span>
          <span className="lv-clock-text">
            <b>{now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}</b>
            <small>
              {now.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' })} · {WEATHER[data?.weather ?? 'sunny'][1]} · {DAYPART_TEXT[daypart]}
            </small>
          </span>
        </div>
        <span style={{ flex: 1 }} />
        <nav className="lv-dock" aria-label="快捷">
          <button
            className={`lv-round${board ? ' on' : ''}`}
            data-tour="board"
            onClick={() => {
              const on = !board
              setSelected(null)
              setTodo(false)
              setBridge(null)
              setBoard(on)
              if (on) void loadBridge()
            }}
            aria-label="任务看板（B）"
            title="任务看板（B）"
          >
            <Ico name="board" />
          </button>
          <button className={`lv-round${bridge !== null ? ' on' : ''}`} data-tour="tasks" onClick={() => (bridge !== null ? setBridge(null) : openBridge())} aria-label={`任务（${asks} 件等你）`} title="Kero-Bridge 任务（R）">
            <Ico name="tasks" />
            {asks > 0 && <span className="lv-badge">{asks}</span>}
          </button>
          <button className={`lv-round${todo ? ' on' : ''}`} data-tour="todo" onClick={() => { setTodo((v) => !v); setSelected(null); setBridge(null) }} aria-label={`等你处理（${waiting}）`} title="等你处理（T）">
            <Ico name="bell" />
            {waiting > 0 && <span className="lv-badge">{waiting > 99 ? '99+' : waiting}</span>}
          </button>
          <Link className="lv-round" data-tour="mail" href="/mail" aria-label={`邮箱（${unread} 封未读）`} title="邮箱">
            <Ico name="mail" />
            {unread > 0 && <span className="lv-badge soft">{unread > 99 ? '99+' : unread}</span>}
          </Link>
          <button
            className={`lv-round${meeting ? ' on' : ''}`}
            data-tour="meet"
            onClick={() => { setMeetManual((v) => !v); setSelected(null); setTodo(false); worldRef.current?.focus(null) }}
            aria-pressed={meeting}
            aria-label={meeting ? '散会' : '开会：全员到会议室集合'}
            title={meeting ? '散会（M）' : '开会（M）'}
          >
            <Ico name="meet" />
          </button>
          <button className="lv-round" data-tour="home" onClick={() => { setSelected(null); setTodo(false); worldRef.current?.home() }} aria-label="回到全景" title="回到全景（H）">
            <Ico name="home" />
          </button>
          <button className="lv-round lv-help" data-tour="help" onClick={startTour} aria-label="重新看引导" title="重新看引导">
            <Ico name="help" />
          </button>
        </nav>
        <TeamRail
          live={byId}
          busy={busy}
          selected={selected ?? tourTeam}
          onPick={(id) => {
            setTodo(false)
            setBridge(null)
            setSelected(id)
            worldRef.current?.focus(inScene(id) ? id : null)
          }}
        />
      </header>

      {sceneState === 'loading' && <div className="lv-center">办公室加载中…</div>}
      {sceneState === 'failed' && <div className="lv-center">3D 场景加载失败了。检查网络后刷新一下试试。</div>}
      {error && <div className="lv-toast">{error}</div>}

      {board && (
        <TaskBoard
          data={data}
          bridge={bview}
          onClose={() => setBoard(false)}
          onOpenTeam={(id) => {
            setBoard(false)
            setSelected(id)
            worldRef.current?.focus(inScene(id) ? id : null)
          }}
          onOpenBridge={(id) => {
            setBoard(false)
            openBridge(id)
          }}
          onOpenHref={(href) => {
            setBoard(false)
            const b = href.match(/^\/live\?bridge=(\d{3,4}|leads)$/)
            const m = href.match(/^\/mail\?m=([^&]+)/)
            if (b) openBridge(b[1])
            else if (m) setMailId(decodeURIComponent(m[1]))
            else if (href.startsWith('http')) window.open(href, '_blank', 'noopener,noreferrer')
            else window.location.href = href
          }}
        />
      )}

      {bridge !== null && !sel && !todo && <BridgePanel focus={bridge} view={bview} onClose={() => setBridge(null)} reload={loadBridge} />}

      {todo && !sel && (
        <aside className="lv-panel" style={{ ['--accent' as string]: '#f2b63d' }} aria-label="等你处理">
          <div className="lv-panel-head">
            <span className="lv-avatar">🔔</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2>等你处理</h2>
              <p>{waiting ? `${waiting} 件事，按房间排好了` : '现在没有要你处理的事 ✿'}</p>
            </div>
            <ReadAll items={(data?.teams ?? []).flatMap((t) => t.pending.slice(0, 6))} onDone={() => void load()} label="✓ 全部清掉" />
            <button className="lv-x" onClick={() => setTodo(false)} aria-label="关闭">
              ✕
            </button>
          </div>
          {(data?.teams ?? [])
            .filter((t) => t.pending.length)
            .map((t) => {
              const def = TEAMS.find((d) => d.id === t.id)!
              return (
                <section key={t.id} style={{ ['--accent' as string]: def.colors.accent }}>
                  <h3 className="lv-h3row">
                    <button className="lv-h3btn" onClick={() => { setTodo(false); setSelected(t.id) }}>
                      {ANIMAL_EMOJI[def.animal]} {def.name} · {t.pending.length}
                    </button>
                    <ReadAll items={t.pending.slice(0, 6)} onDone={() => void load()} />
                  </h3>
                  <ul className="lv-list">
                    {t.pending.slice(0, 6).map((p, i) => (
                      <li key={i}>
                        {p.href ? (
                          <Link href={p.href} onClick={(e) => openMail(e, p.href)} {...(p.href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}>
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
                </section>
              )
            })}
        </aside>
      )}

      {sel && (
        <aside className="lv-panel" style={{ ['--accent' as string]: sel.colors.accent }} aria-label={`${sel.name} 房间`}>
          <div className="lv-panel-head">
            <span className="lv-avatar">{ANIMAL_EMOJI[sel.animal]}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2>{sel.name}</h2>
              <p>
                {sel.char} · {STATE_TEXT[busy[sel.id] ? 'working' : selLive?.pending.length ? 'alert' : selLive?.state ?? 'idle']}
              </p>
            </div>
            <button className="lv-x" onClick={() => setSelected(null)} aria-label="关闭">
              ✕
            </button>
          </div>

          {(busy[sel.id] || selLive?.bubble) && <div className="lv-say">{busy[sel.id] ? '收到！正在办…' : selLive?.bubble}</div>}

          {!!selLive?.stats.length && (
            <div className="lv-stats">
              {selLive.stats.map((s) => (
                <div key={s.label} className="lv-stat">
                  <b>{s.value}</b>
                  <span>{s.label}</span>
                </div>
              ))}
            </div>
          )}

          {(sel.id === 'dev' || sel.id === 'boss') && (
            <button className="lv-cta" onClick={() => openBridge()}>
              打开任务板 →{asks ? `（${asks} 件等你）` : ''}
            </button>
          )}

          {sel.id === 'biz' && (
            <button className="lv-cta" onClick={() => openBridge('leads')}>
              打开今日线索 →
            </button>
          )}

          {sel.id === 'mail' && (
            <Link href="/mail" className="lv-cta">
              打开收件台 →
            </Link>
          )}

          {sel.id === 'boss' && data?.brief && (
            <section className="lv-brief">
              <h3>☀️ 今日早报</h3>
              <div className="lv-brief-card">
                <b>{data.brief.push}</b>
                {data.brief.text && <p>{data.brief.text}</p>}
              </div>
            </section>
          )}

          <TaskBox key={sel.id} team={sel} onBusy={(b) => setBusy((m) => ({ ...m, [sel.id]: b }))} onChanged={() => void load()} />

          {!!selLive?.pending.length && (
            <section>
              <h3 className="lv-h3row">
                <span>❗ 等你处理</span>
                <ReadAll items={selLive.pending} onDone={() => void load()} />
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

          <AgentList
            key={sel.id}
            agents={selLive?.agents ?? sel.agents.map((a) => ({ id: a.id, name: a.name, state: a.live ? 'idle' : 'planned', line: a.does }))}
          />

          {!!selLive?.recent.length && (
            <section>
              <h3>最近</h3>
              <ul className="lv-list small">
                {selLive.recent.map((p, i) => (
                  <li key={i}>
                    {p.href ? (
                      <Link href={p.href} onClick={(e) => openMail(e, p.href)} {...(p.href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}>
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
            </section>
          )}
        </aside>
      )}
    </div>
  )
}
