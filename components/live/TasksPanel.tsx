'use client'

// 任务: the one place for every task in the office (Jason 12-05: the board and the 任务 panel were two places for the
// same thing). Tabs by what it needs — 等你 / 在做 / 排队 / 完成 — plus 线索. Each card wears its animal's face:
//   · tasks Jason handed to an animal (GET /api/live/tasks, lib/live/tasks.ts)
//   · Kero-Bridge tasks, which live in 阿木's room (dev) — the full card with its question and reply box (BridgePanel.tsx)
//   · each room's 等你处理 items (LiveData.teams[].pending), opened where they are handled
// The faces along the top filter by animal. Kero-Bridge's pause switch stays in the header.
// Calm on purpose (Jason 12-05: a task list must not make you anxious): no red counters, 等你 grouped by animal with
// only the first few shown, one click to mark a room's mail as seen.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { TEAMS, type LiveData, type LiveItem, type LiveTask, type TeamId } from '@/lib/live/teams'
import type { BridgeTask } from '@/lib/live/bridge'
import { Card, LeadsTab, RUNNER_TEXT, type BridgeView } from './BridgePanel'
import { Face } from './TeamRail'

export type Tab = 'waiting' | 'working' | 'queued' | 'done' | 'leads'
const TABS: { id: Exclude<Tab, 'leads'>; title: string; empty: string }[] = [
  { id: 'waiting', title: '等你', empty: '都处理好了，歇会儿吧 ✿' },
  { id: 'working', title: '在做', empty: '现在没人在忙' },
  { id: 'queued', title: '排队', empty: '没有排着的事' },
  { id: 'done', title: '完成', empty: '还没有完成的事' },
]
type Frame = 'working' | 'waiting' | 'done' | 'idle' | 'sleeping' | 'error'
const FRAME: Record<Exclude<Tab, 'leads'>, Frame> = { waiting: 'waiting', working: 'working', queued: 'idle', done: 'done' }

const BRIDGE_TEAM: TeamId = 'dev' // Kero-Bridge is 阿木's room
const BRIDGE_TAB: Record<string, Exclude<Tab, 'leads'> | null> = {
  needs_jason: 'waiting',
  in_progress: 'working',
  needs_manager: 'working',
  blocked: 'working',
  open: 'queued',
  done: 'done',
  dropped: null,
}
const PENDING_SHOWN = 3
const DONE_SHOWN = 15

type Item =
  | { kind: 'bridge'; key: string; tab: Exclude<Tab, 'leads'>; team: TeamId; at?: string; t: BridgeTask }
  | { kind: 'task'; key: string; tab: Exclude<Tab, 'leads'>; team: TeamId; at?: string; t: LiveTask }
  | { kind: 'pending'; key: string; tab: 'waiting'; team: TeamId; at?: string; p: LiveItem }

const time = (iso?: string) => (iso ? Date.parse(iso) || 0 : 0)

function when(iso?: string): string {
  const t = time(iso)
  if (!t) return iso ?? ''
  const mins = Math.round((Date.now() - t) / 60_000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return `${mins} 分钟前`
  if (mins < 24 * 60) return `${Math.round(mins / 60)} 小时前`
  return new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

/** Pure: every task in the office, sorted into the four tabs. */
export function collectItems(tasks: LiveTask[], view: BridgeView | null, data: LiveData | null): Item[] {
  const items: Item[] = []
  for (const t of view?.snapshot?.tasks ?? []) {
    const tab = BRIDGE_TAB[t.status]
    if (tab) items.push({ kind: 'bridge', key: `b-${t.id}`, tab, team: BRIDGE_TEAM, at: t.updated, t })
  }
  for (const t of tasks) {
    const tab = t.status === 'working' ? 'working' : t.status === 'waiting' ? 'queued' : 'done'
    items.push({ kind: 'task', key: `t-${t.id}`, tab, team: t.team, at: t.at, t })
  }
  for (const team of data?.teams ?? [])
    team.pending.forEach((p, i) => items.push({ kind: 'pending', key: `p-${team.id}-${i}-${p.href ?? p.title}`, tab: 'waiting', team: team.id, p }))
  return items
}

const teamOf = (id: TeamId) => TEAMS.find((t) => t.id === id)!

/** The mail id behind a pending item (lib/live/data.ts mailItem: href /mail?m=<id>); other items have none. */
const mailIdOf = (href?: string) => (href?.startsWith('/mail?m=') ? decodeURIComponent(href.slice('/mail?m='.length)) : null)

/** 一键已读 (Jason 12-04): marks the listed mails read and moves them out of 需要处理 (label 已处理, still in the
 *  mailbox — the same as 「处理完」 on one mail), so the list clears in one click. Non-mail items stay. */
export function ReadAll({ items, onDone, label = '✓ 看过了' }: { items: { href?: string }[]; onDone: () => void; label?: string }) {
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
    <button className="lv-readall" onClick={() => void go()} disabled={busy} title="标成已读，移出「等你」（邮箱「已处理」里还能找到）">
      {busy ? '处理中…' : label}
    </button>
  )
}

/** One animal's 等你 items: the first few, the rest folded, and 看过了 for its mail. */
function PendingGroup({ team, items, onOpen, onCleared }: { team: TeamId; items: LiveItem[]; onOpen: (p: LiveItem) => void; onCleared: () => void }) {
  const [all, setAll] = useState(false)
  const def = teamOf(team)
  const shown = all ? items : items.slice(0, PENDING_SHOWN)
  return (
    <li className="lv-tk-group" style={{ ['--accent' as string]: def.colors.accent }}>
      <div className="lv-tk-group-head">
        <Face animal={def.animal} frame="idle" size={26} />
        <b>{def.char}</b>
        <span>
          {def.name} · {items.length}
        </span>
        <span style={{ flex: 1 }} />
        <ReadAll items={items} onDone={onCleared} />
      </div>
      <ul>
        {shown.map((p, i) => (
          <li key={i}>
            <button className="lv-tk-row" onClick={() => onOpen(p)} title={p.sub ? `${p.title}\n${p.sub}` : p.title}>
              <span className="t">{p.title}</span>
              <span className="s">{[p.sub, p.at].filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        ))}
      </ul>
      {items.length > PENDING_SHOWN && (
        <button className="lv-agents-more" onClick={() => setAll((v) => !v)}>
          {all ? '收起 ▴' : `还有 ${items.length - PENDING_SHOWN} 件 ▾`}
        </button>
      )}
    </li>
  )
}

function TaskCard({ t, open, onToggle, onRoom }: { t: LiveTask; open: boolean; onToggle: () => void; onRoom: () => void }) {
  const team = teamOf(t.team)
  const frame: Frame = t.status === 'working' ? 'working' : t.status === 'failed' ? 'error' : t.status === 'waiting' ? 'idle' : 'done'
  const lead = t.status === 'working' ? '收到！正在办…' : t.status === 'waiting' ? '记下了，等接上需要的东西' : t.status === 'failed' ? '这次没办成' : t.reply
  return (
    <li className="lv-br-card lv-tk-card" data-status={t.status} style={{ ['--accent' as string]: team.colors.accent }}>
      <button className="lv-br-head" onClick={onToggle} aria-expanded={open}>
        <Face animal={team.animal} frame={frame} size={30} />
        <span className="lv-br-title">{t.text}</span>
        <span className="lv-br-chev">{open ? '▾' : '▸'}</span>
      </button>
      {lead && <p className={`lv-br-lead${open ? '' : ' clamp'}`}>{lead}</p>}
      <div className="lv-tk-meta">
        <span>
          {team.char} · {when(t.at)}
        </span>
        {open && (
          <button className="lv-tk-link" onClick={onRoom}>
            去{team.name} →
          </button>
        )}
      </div>
    </li>
  )
}

export function TasksPanel({
  focus,
  view,
  data,
  onClose,
  reload,
  onOpenTeam,
  onOpenHref,
  onCleared,
}: {
  /** '' the list · 'leads' · a Kero-Bridge task id to open */
  focus: string
  view: BridgeView | null
  data: LiveData | null
  onClose: () => void
  reload: () => Promise<void>
  onOpenTeam: (id: TeamId) => void
  onOpenHref: (href: string) => void
  /** after 看过了: reload the office's data */
  onCleared: () => void
}) {
  const [tasks, setTasks] = useState<LiveTask[]>([])
  const [taskErr, setTaskErr] = useState(false)
  const loadTasks = useCallback(async () => {
    try {
      const r = await fetch('/api/live/tasks', { cache: 'no-store' })
      if (!r.ok) throw new Error(String(r.status))
      const j = await r.json()
      setTasks(Array.isArray(j?.tasks) ? j.tasks : [])
      setTaskErr(false)
    } catch {
      setTaskErr(true)
    }
  }, [])
  useEffect(() => {
    void loadTasks()
    const t = setInterval(() => {
      void reload()
      void loadTasks()
    }, 15_000)
    return () => clearInterval(t)
  }, [reload, loadTasks])

  const items = useMemo(() => collectItems(tasks, view, data), [tasks, view, data])
  const [filter, setFilter] = useState<TeamId | null>(null)
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set(/^\d+$/.test(focus) ? [`b-${focus}`] : []))
  const toggle = (key: string) =>
    setOpenIds((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })

  // which tab to start on: the one holding the focused task, else 等你 when something waits, else 在做
  const [tab, setTab] = useState<Tab | null>(focus === 'leads' ? 'leads' : null)
  const counts = useMemo(() => {
    const c = { waiting: 0, working: 0, queued: 0, done: 0 }
    for (const it of items) if (!filter || it.team === filter) c[it.tab]++
    return c
  }, [items, filter])
  const started = useRef(false)
  useEffect(() => {
    if (started.current || tab || (!view && !tasks.length)) return
    started.current = true
    const focused = /^\d+$/.test(focus) ? items.find((it) => it.key === `b-${focus}`) : undefined
    setTab(focused ? focused.tab : counts.waiting ? 'waiting' : 'working')
  }, [view, tasks.length, items, counts.waiting, focus, tab])
  useEffect(() => {
    if (!/^\d+$/.test(focus) || !tab) return
    requestAnimationFrame(() => document.getElementById(`bridge-${focus}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }, [focus, tab])

  const faces = useMemo(() => TEAMS.filter((t) => items.some((it) => it.team === t.id)), [items])
  const current: Tab = tab ?? 'waiting'
  let list = current === 'leads' ? [] : items.filter((it) => it.tab === current && (!filter || it.team === filter))
  list = [...list].sort((a, b) => time(b.at) - time(a.at))
  // 等你: the room items go in one quiet group per animal, after the decisions Kero-Bridge waits on
  const groups: [TeamId, LiveItem[]][] = []
  for (const it of list) {
    if (it.kind !== 'pending') continue
    const g = groups.find(([t]) => t === it.team)
    if (g) g[1].push(it.p)
    else groups.push([it.team, [it.p]])
  }
  const hidden = current === 'done' ? Math.max(0, list.length - DONE_SHOWN) : 0
  if (hidden) list = list.slice(0, DONE_SHOWN)

  const r = view?.runner
  const [switching, setSwitching] = useState(false)
  const paused = view?.command ? view.command.cmd === 'pause' : !!r?.paused
  async function pause() {
    setSwitching(true)
    try {
      await fetch('/api/live/bridge/msg', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: paused ? 'resume' : 'pause' }) })
      await reload()
    } finally {
      setSwitching(false)
    }
  }
  const runnerLine = r ? `Kero-Bridge ${r.paused ? '已暂停' : RUNNER_TEXT[r.state] ?? r.state}${r.task && r.state === 'running' ? ` · ${r.task.id}` : ''}` : 'Kero-Bridge 还没连上'
  const pendingSwitch = view?.command ? (view.command.cmd === 'pause' ? '（暂停中，等电脑来取…）' : '（继续，等电脑来取…）') : ''
  const emptyText = TABS.find((x) => x.id === current)?.empty ?? ''

  return (
    <aside className="lv-panel lv-br lv-tk" style={{ ['--accent' as string]: '#9b7ad1' }} aria-label="任务">
      <div className="lv-panel-head">
        <span className="lv-avatar">📋</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>任务</h2>
          <p>
            {runnerLine}
            {pendingSwitch}
          </p>
        </div>
        <button className={`lv-br-btn${paused ? ' primary' : ''}`} disabled={switching || !r} onClick={pause} title={paused ? 'Kero-Bridge 继续接任务' : '暂停 Kero-Bridge：做完手上这个就不再接新任务'}>
          {paused ? '▶ 继续' : '⏸ 暂停'}
        </button>
        <button className="lv-x" onClick={onClose} aria-label="关闭">
          ✕
        </button>
      </div>

      <div className="lv-br-tabs lv-tk-tabs" role="tablist">
        {TABS.map((x) => (
          <button key={x.id} role="tab" aria-selected={current === x.id} className={current === x.id ? 'on' : ''} onClick={() => setTab(x.id)}>
            {x.title}
            {x.id !== 'done' && counts[x.id] > 0 && <small>{counts[x.id]}</small>}
          </button>
        ))}
        <button role="tab" aria-selected={current === 'leads'} className={current === 'leads' ? 'on' : ''} onClick={() => setTab('leads')}>
          线索
        </button>
      </div>

      {current !== 'leads' && faces.length > 1 && (
        <div className="lv-tk-faces" role="toolbar" aria-label="按动物筛选">
          <button className={!filter ? 'on' : ''} onClick={() => setFilter(null)}>
            全部
          </button>
          {faces.map((t) => (
            <button key={t.id} className={filter === t.id ? 'on' : ''} onClick={() => setFilter(filter === t.id ? null : t.id)} title={`${t.char} · ${t.name}`} aria-label={`${t.char} · ${t.name}`} style={{ ['--accent' as string]: t.colors.accent }}>
              <Face animal={t.animal} frame="idle" size={28} />
            </button>
          ))}
        </div>
      )}

      {taskErr && current !== 'leads' && <p className="lv-br-err lv-tk-err">动物们的任务暂时读不到，稍后自动重试</p>}

      {current === 'leads' ? (
        view?.snapshot ? <LeadsTab v={view} /> : <p className="lv-br-empty">正在打开…</p>
      ) : !view && !tasks.length ? (
        <p className="lv-br-empty">正在打开…</p>
      ) : list.length === 0 ? (
        <p className="lv-br-empty lv-tk-empty">{emptyText}</p>
      ) : (
        <ul className="lv-br-list lv-tk-list">
          {list.map((it) => {
            if (it.kind === 'bridge') {
              const def = teamOf(it.team)
              return (
                <Card
                  key={it.key}
                  t={it.t}
                  runner={r ?? null}
                  open={openIds.has(it.key)}
                  msgs={(view?.messages ?? []).filter((m) => m.tid === it.t.id)}
                  onToggle={() => toggle(it.key)}
                  onSent={() => void reload()}
                  face={<Face animal={def.animal} frame={it.tab === 'waiting' ? 'idle' : FRAME[it.tab]} size={30} />}
                />
              )
            }
            if (it.kind === 'task') return <TaskCard key={it.key} t={it.t} open={openIds.has(it.key)} onToggle={() => toggle(it.key)} onRoom={() => onOpenTeam(it.team)} />
            return null
          })}
          {groups.map(([team, ps]) => (
            <PendingGroup key={team} team={team} items={ps} onCleared={onCleared} onOpen={(p) => (p.href ? onOpenHref(p.href) : onOpenTeam(team))} />
          ))}
        </ul>
      )}
      {hidden > 0 && <p className="lv-br-foot">还有 {hidden} 件更早的</p>}
      {view?.snapshot && current !== 'leads' && (
        <p className="lv-br-foot">
          Kero-Bridge {new Date(view.snapshot.received).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} 更新 · 快捷键 B 打开 / 关闭
        </p>
      )}
    </aside>
  )
}
