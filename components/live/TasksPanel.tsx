'use client'

// 任务: the one place for every task in the office (Jason 12-05: the board and the 任务 panel were two places for the
// same thing). Tabs by what it needs — 等你 / 在做 / 排队 / 日程 / 完成 (日程: CalendarTab.tsx). Each card wears its animal's face:
//   · tasks Jason handed to an animal (GET /api/live/tasks, lib/live/tasks.ts)
//   · each room's 等你处理 items (LiveData.teams[].pending), opened where they are handled
// The faces along the top filter by animal. (Kero-Bridge tasks, its reply box, pause switch and 线索 tab lived here
// until Kero-Bridge was removed on 2026-12-07.)
// Calm on purpose (Jason 12-05: a task list must not make you anxious): no red counters, 等你 grouped by animal with
// only the first few shown, one click to mark a room's mail as seen.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { TEAMS, type LiveData, type LiveItem, type LiveTask, type TeamId } from '@/lib/live/teams'
import { Face } from './TeamRail'
import { CalendarTab } from './CalendarTab'
import { t, t as tr, tx, useLang } from '@/lib/live/i18n'

export type Tab = 'waiting' | 'working' | 'queued' | 'done'
type View = Tab | 'calendar'
const TABS: { id: View; title: string; empty: string }[] = [
  { id: 'waiting', title: '等你', empty: '都处理好了，歇会儿吧 ✿' },
  { id: 'working', title: '在做', empty: '现在没人在忙' },
  { id: 'queued', title: '排队', empty: '没有排着的事' },
  { id: 'calendar', title: '日程', empty: '' },
  { id: 'done', title: '完成', empty: '还没有完成的事' },
]
type Frame = 'working' | 'waiting' | 'done' | 'idle' | 'sleeping' | 'error'
const PENDING_SHOWN = 3
const DONE_SHOWN = 15

type Item =
  | { kind: 'task'; key: string; tab: Tab; team: TeamId; at?: string; t: LiveTask }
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
export function collectItems(tasks: LiveTask[], data: LiveData | null): Item[] {
  const items: Item[] = []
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
export function ReadAll({ items, onDone, label = tr('✓ 看过了') }: { items: { href?: string }[]; onDone: () => void; label?: string }) {
  useLang()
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
      alert(tr('没标上，稍后再试。'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <button className="lv-readall" onClick={() => void go()} disabled={busy} title={tr('标成已读，移出「等你」（邮箱「已处理」里还能找到）')}>
      {busy ? tr('处理中…') : label}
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
        <b>{tr(def.char)}</b>
        <span>
          {tr(def.name)} · {items.length}
        </span>
        <span style={{ flex: 1 }} />
        <ReadAll items={items} onDone={onCleared} />
      </div>
      <ul>
        {shown.map((p, i) => (
          <li key={i}>
            <button className="lv-tk-row" onClick={() => onOpen(p)} title={p.sub ? `${tx(p.title)}\n${tx(p.sub)}` : tx(p.title)}>
              <span className="t">{tx(p.title)}</span>
              <span className="s">{[tx(p.sub), tx(p.at)].filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        ))}
      </ul>
      {items.length > PENDING_SHOWN && (
        <button className="lv-agents-more" onClick={() => setAll((v) => !v)}>
          {all ? tr('收起 ▴') : tr('还有 {n} 件 ▾', { n: items.length - PENDING_SHOWN })}
        </button>
      )}
    </li>
  )
}

function TaskCard({ t, open, onToggle, onRoom }: { t: LiveTask; open: boolean; onToggle: () => void; onRoom: () => void }) {
  const team = teamOf(t.team)
  const frame: Frame = t.status === 'working' ? 'working' : t.status === 'failed' ? 'error' : t.status === 'waiting' ? 'idle' : 'done'
  const lead = t.status === 'working' ? tr('收到！正在办…') : t.status === 'waiting' ? tr('记下了，等接上需要的东西') : t.status === 'failed' ? tr('这次没办成') : t.reply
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
          {tr(team.char)} · {tx(when(t.at))}
        </span>
        {open && (
          <button className="lv-tk-link" onClick={onRoom}>
            {tr('去{room} →', { room: tr(team.name) })}
          </button>
        )}
      </div>
    </li>
  )
}

export function TasksPanel({
  data,
  onClose,
  onOpenTeam,
  onOpenHref,
  onCleared,
}: {
  data: LiveData | null
  onClose: () => void
  onOpenTeam: (id: TeamId) => void
  onOpenHref: (href: string) => void
  /** after 看过了: reload the office's data */
  onCleared: () => void
}) {
  useLang()
  const [tasks, setTasks] = useState<LiveTask[]>([])
  const [taskErr, setTaskErr] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const loadTasks = useCallback(async () => {
    try {
      const r = await fetch('/api/live/tasks', { cache: 'no-store' })
      if (!r.ok) throw new Error(String(r.status))
      const j = await r.json()
      setTasks(Array.isArray(j?.tasks) ? j.tasks : [])
      setTaskErr(false)
    } catch {
      setTaskErr(true)
    } finally {
      setLoaded(true)
    }
  }, [])
  useEffect(() => {
    void loadTasks()
    const t = setInterval(loadTasks, 15_000)
    return () => clearInterval(t)
  }, [loadTasks])

  const items = useMemo(() => collectItems(tasks, data), [tasks, data])
  const [filter, setFilter] = useState<TeamId | null>(null)
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set())
  const toggle = (key: string) =>
    setOpenIds((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })

  // which tab to start on: 等你 when something waits, else 在做
  const [tab, setTab] = useState<View | null>(null)
  const counts = useMemo(() => {
    const c = { waiting: 0, working: 0, queued: 0, done: 0 }
    for (const it of items) if (!filter || it.team === filter) c[it.tab]++
    return c
  }, [items, filter])
  const started = useRef(false)
  useEffect(() => {
    if (started.current || tab || !loaded) return
    started.current = true
    setTab(counts.waiting ? 'waiting' : 'working')
  }, [loaded, counts.waiting, tab])

  const faces = useMemo(() => TEAMS.filter((t) => items.some((it) => it.team === t.id)), [items])
  const current: View = tab ?? 'waiting'
  let list = items.filter((it) => it.tab === current && (!filter || it.team === filter))
  list = [...list].sort((a, b) => time(b.at) - time(a.at))
  // 等你: the room items go in one quiet group per animal
  const groups: [TeamId, LiveItem[]][] = []
  for (const it of list) {
    if (it.kind !== 'pending') continue
    const g = groups.find(([t]) => t === it.team)
    if (g) g[1].push(it.p)
    else groups.push([it.team, [it.p]])
  }
  const hidden = current === 'done' ? Math.max(0, list.length - DONE_SHOWN) : 0
  if (hidden) list = list.slice(0, DONE_SHOWN)

  const emptyText = tr(TABS.find((x) => x.id === current)?.empty ?? '')

  return (
    <aside className="lv-panel lv-br lv-tk" style={{ ['--accent' as string]: '#9b7ad1' }} aria-label={tr('任务')}>
      <div className="lv-panel-head">
        <span className="lv-avatar">📋</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>{tr('任务')}</h2>
          <p>{tr('动物们的事、等你看的、这周日程 · 快捷键 B')}</p>
        </div>
        <button className="lv-x" onClick={onClose} aria-label={t('关闭')}>
          ✕
        </button>
      </div>

      <div className="lv-br-tabs lv-tk-tabs" role="tablist">
        {TABS.map((x) => (
          <button key={x.id} role="tab" aria-selected={current === x.id} className={current === x.id ? 'on' : ''} onClick={() => setTab(x.id)}>
            {tr(x.title)}
            {x.id !== 'done' && x.id !== 'calendar' && counts[x.id] > 0 && <small>{counts[x.id]}</small>}
          </button>
        ))}
      </div>

      {faces.length > 1 && current !== 'calendar' && (
        <div className="lv-tk-faces" role="toolbar" aria-label={tr('按动物筛选')}>
          <button className={!filter ? 'on' : ''} onClick={() => setFilter(null)}>
            {tr('全部')}
          </button>
          {faces.map((t) => (
            <button key={t.id} className={filter === t.id ? 'on' : ''} onClick={() => setFilter(filter === t.id ? null : t.id)} title={`${tr(t.char)} · ${tr(t.name)}`} aria-label={`${tr(t.char)} · ${tr(t.name)}`} style={{ ['--accent' as string]: t.colors.accent }}>
              <Face animal={t.animal} frame="idle" size={28} />
            </button>
          ))}
        </div>
      )}

      {taskErr && <p className="lv-br-err lv-tk-err">{tr('动物们的任务暂时读不到，稍后自动重试')}</p>}

      {current === 'calendar' ? (
        <CalendarTab onOpenTeam={onOpenTeam} onOpenHref={onOpenHref} />
      ) : !loaded && !items.length ? (
        <p className="lv-br-empty">{tr('正在打开…')}</p>
      ) : list.length === 0 ? (
        <p className="lv-br-empty lv-tk-empty">{emptyText}</p>
      ) : (
        <ul className="lv-br-list lv-tk-list">
          {list.map((it) => {
            if (it.kind === 'task') return <TaskCard key={it.key} t={it.t} open={openIds.has(it.key)} onToggle={() => toggle(it.key)} onRoom={() => onOpenTeam(it.team)} />
            return null
          })}
          {groups.map(([team, ps]) => (
            <PendingGroup key={team} team={team} items={ps} onCleared={onCleared} onOpen={(p) => (p.href ? onOpenHref(p.href) : onOpenTeam(team))} />
          ))}
        </ul>
      )}
      {hidden > 0 && current !== 'calendar' && <p className="lv-br-foot">{tr('还有 {n} 件更早的', { n: hidden })}</p>}
    </aside>
  )
}
