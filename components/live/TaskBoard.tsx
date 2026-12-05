'use client'

// 任务看板 (Kero-Bridge task 030): everything in the office on one board, in four columns —
// 排队 / 干活中 / 等你 / 完成. It brings together what the office already has:
//   · tasks Jason handed to an animal (GET /api/live/tasks, lib/live/tasks.ts)
//   · Kero-Bridge tasks from the runner's snapshot (lib/live/bridge.ts)
//   · each room's 等你处理 items (LiveData.teams[].pending)
// Read-only: a card opens the place where it is handled (the room, the Kero-Bridge panel, the mail drawer).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ANIMAL_EMOJI, TEAMS, type LiveData, type LiveTask, type TeamId } from '@/lib/live/teams'
import type { BridgeView } from './BridgePanel'

type Col = 'queued' | 'working' | 'waiting' | 'done'
const COLS: { id: Col; title: string; empty: string }[] = [
  { id: 'queued', title: '排队', empty: '没有排队的事' },
  { id: 'working', title: '干活中', empty: '大家都闲着' },
  { id: 'waiting', title: '等你', empty: '没有要你处理的事 ✿' },
  { id: 'done', title: '完成', empty: '还没有完成的事' },
]

/** where a card comes from: one of the rooms, or Kero-Bridge (the home runner) */
type Source = TeamId | 'bridge'

export type BoardCard = {
  key: string
  col: Col
  source: Source
  title: string
  sub?: string
  /** small tag on the card: 卡住了 / 没办成 / 总管处理中 … */
  tag?: string
  /** ISO time when known, for sorting; otherwise the card keeps its place */
  at?: string
  /** a time already written for people (the pending items carry one) */
  atText?: string
  open: { kind: 'team'; team: TeamId } | { kind: 'bridge'; id: string } | { kind: 'href'; href: string }
}

const PENDING_PER_TEAM = 6
const DONE_SHOWN = 12

const BRIDGE_COL: Record<string, Col | null> = {
  open: 'queued',
  in_progress: 'working',
  needs_manager: 'working',
  blocked: 'working',
  needs_jason: 'waiting',
  done: 'done',
  dropped: null,
}
const BRIDGE_TAG: Record<string, string> = { needs_manager: '总管处理中', blocked: '卡住了' }

const oneLine = (s: string, max = 90) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

function when(iso?: string): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const mins = Math.round((Date.now() - t) / 60_000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return `${mins} 分钟前`
  if (mins < 24 * 60) return `${Math.round(mins / 60)} 小时前`
  return new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

/** Pure: builds the board's cards from the three sources. */
export function boardCards(tasks: LiveTask[], bridge: BridgeView | null, data: LiveData | null): BoardCard[] {
  const cards: BoardCard[] = []
  for (const t of tasks) {
    const col: Col = t.status === 'working' ? 'working' : t.status === 'waiting' ? 'queued' : 'done'
    cards.push({
      key: `task-${t.id}`,
      col,
      source: t.team,
      title: oneLine(t.text),
      sub: t.status === 'waiting' ? '记下了，等接上需要的东西' : t.reply ? oneLine(t.reply, 70) : undefined,
      tag: t.status === 'failed' ? '没办成' : undefined,
      at: t.at,
      open: { kind: 'team', team: t.team },
    })
  }
  for (const b of bridge?.snapshot?.tasks ?? []) {
    const col = BRIDGE_COL[b.status]
    if (!col) continue
    cards.push({
      key: `bridge-${b.id}`,
      col,
      source: 'bridge',
      title: `#${b.id} ${oneLine(b.title, 70)}`,
      sub: b.lead ? oneLine(b.lead, 80) : undefined,
      tag: BRIDGE_TAG[b.status],
      at: b.updated,
      open: { kind: 'bridge', id: b.id },
    })
  }
  for (const team of data?.teams ?? []) {
    team.pending.slice(0, PENDING_PER_TEAM).forEach((p, i) => {
      cards.push({
        key: `pending-${team.id}-${i}-${p.href ?? p.title}`,
        col: 'waiting',
        source: team.id,
        title: oneLine(p.title),
        sub: p.sub ? oneLine(p.sub, 70) : undefined,
        atText: p.at,
        open: p.href ? { kind: 'href', href: p.href } : { kind: 'team', team: team.id },
      })
    })
  }
  return cards
}

function sourceLabel(s: Source) {
  if (s === 'bridge') return { emoji: '🛠️', name: 'Kero-Bridge', accent: '#9a8c7c' }
  const t = TEAMS.find((x) => x.id === s)!
  return { emoji: ANIMAL_EMOJI[t.animal], name: t.name, accent: t.colors.accent }
}

export function TaskBoard({
  data,
  bridge,
  onClose,
  onOpenTeam,
  onOpenBridge,
  onOpenHref,
}: {
  data: LiveData | null
  bridge: BridgeView | null
  onClose: () => void
  onOpenTeam: (id: TeamId) => void
  onOpenBridge: (id: string) => void
  onOpenHref: (href: string) => void
}) {
  const [tasks, setTasks] = useState<LiveTask[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [filter, setFilter] = useState<Source | 'all'>('all')

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/live/tasks', { cache: 'no-store' })
      if (!r.ok) throw new Error(String(r.status))
      const j = await r.json()
      setTasks(Array.isArray(j?.tasks) ? j.tasks : [])
      setErr(null)
    } catch {
      setErr('动物们的任务暂时读不到，看板上只有 Kero-Bridge 和等你处理的事')
    }
  }, [])
  useEffect(() => {
    void load()
    const t = setInterval(load, 30_000)
    return () => clearInterval(t)
  }, [load])

  const cards = useMemo(() => boardCards(tasks, bridge, data), [tasks, bridge, data])
  const sources = useMemo(() => {
    const seen = new Set(cards.map((c) => c.source))
    const order: Source[] = [...TEAMS.map((t) => t.id), 'bridge']
    return order.filter((s) => seen.has(s))
  }, [cards])
  const shown = filter === 'all' ? cards : cards.filter((c) => c.source === filter)

  const columns = COLS.map((c) => {
    let list = shown.filter((x) => x.col === c.id)
    // newest first where a time is known; cards without one (pending items) keep the room's own order
    list = [...list].sort((a, b) => (b.at ? Date.parse(b.at) || 0 : 0) - (a.at ? Date.parse(a.at) || 0 : 0))
    const more = c.id === 'done' ? Math.max(0, list.length - DONE_SHOWN) : 0
    if (more) list = list.slice(0, DONE_SHOWN)
    return { ...c, list, more, total: shown.filter((x) => x.col === c.id).length }
  })

  const open = (c: BoardCard) => {
    if (c.open.kind === 'team') onOpenTeam(c.open.team)
    else if (c.open.kind === 'bridge') onOpenBridge(c.open.id)
    else onOpenHref(c.open.href)
  }

  return (
    <div className="lv-board-wrap" role="dialog" aria-label="任务看板" onClick={onClose}>
      <section className="lv-board" onClick={(e) => e.stopPropagation()}>
        <div className="lv-board-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2>任务看板</h2>
            <p>办公室里所有的事，一眼看完</p>
          </div>
          <button className="lv-x" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>

        <div className="lv-board-filters" role="toolbar" aria-label="按房间筛选">
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
            全部 · {cards.length}
          </button>
          {sources.map((s) => {
            const l = sourceLabel(s)
            return (
              <button key={s} className={filter === s ? 'on' : ''} onClick={() => setFilter(filter === s ? 'all' : s)} style={{ ['--accent' as string]: l.accent }}>
                {l.emoji} {l.name} · {cards.filter((c) => c.source === s).length}
              </button>
            )
          })}
        </div>

        {err && <p className="lv-board-err">{err}</p>}

        <div className="lv-board-cols">
          {columns.map((c) => (
            <div key={c.id} className="lv-board-col" data-col={c.id}>
              <h3>
                {c.title} <small>{c.total}</small>
              </h3>
              {c.list.length === 0 ? (
                <p className="lv-board-empty">{c.empty}</p>
              ) : (
                <ul>
                  {c.list.map((x) => {
                    const l = sourceLabel(x.source)
                    return (
                      <li key={x.key}>
                        <button className="lv-board-card" onClick={() => open(x)} style={{ ['--accent' as string]: l.accent }} title={x.sub ? `${x.title}\n${x.sub}` : x.title}>
                          <span className="who">
                            {l.emoji} {l.name}
                            {x.tag && <em>{x.tag}</em>}
                          </span>
                          <span className="t">{x.title}</span>
                          {x.sub && <span className="s">{x.sub}</span>}
                          {(x.at || x.atText) && <span className="when">{x.atText ?? when(x.at)}</span>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
              {c.more > 0 && <p className="lv-board-empty">还有 {c.more} 件更早的</p>}
            </div>
          ))}
        </div>

        <p className="lv-board-keys">
          快捷键：<kbd>B</kbd> 看板 · <kbd>T</kbd> 等你处理 · <kbd>R</kbd> Kero-Bridge · <kbd>1</kbd>–<kbd>9</kbd> <kbd>0</kbd> 房间 · <kbd>M</kbd> 开会 · <kbd>H</kbd> 全景 · <kbd>Esc</kbd> 关闭
        </p>
      </section>
    </div>
  )
}
