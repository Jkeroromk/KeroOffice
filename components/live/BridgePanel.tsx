'use client'

// Kero-Bridge in the office (lib/live/bridge.ts): every task that is not finished, needs_jason pinned on top with
// its question and a reply box, needs_manager in a calm 总管处理中 group (no reply box: the manager answers), today's leads, and the runner's pause switch. Replaces the GitHub issues for Jason;
// they keep working as a fallback.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BridgeMsg, BridgeSnapshot, BridgeStatus, BridgeTask, BridgeCmd } from '@/lib/live/bridge'
import type { RunnerStatus } from '@/lib/live/runner'

export type BridgeView = {
  snapshot: BridgeSnapshot | null
  runner: RunnerStatus | null
  messages: BridgeMsg[]
  command: BridgeCmd | null
}

export async function fetchBridge(): Promise<BridgeView | null> {
  const r = await fetch('/api/live/bridge', { cache: 'no-store' })
  if (!r.ok) return null
  return r.json()
}

/** what the dock badge counts: only what Jason himself has to answer (needs_manager / blocked go to the manager) */
export const asksJason = (tasks: { status: BridgeStatus }[]) => tasks.filter((t) => t.status === 'needs_jason').length

const GROUPS: { status: BridgeStatus; title: string }[] = [
  { status: 'needs_jason', title: '❓ 等你决定' },
  { status: 'in_progress', title: '▶ 在跑' },
  { status: 'needs_manager', title: '🧭 总管处理中' },
  { status: 'blocked', title: '⛔ 卡住了' },
  { status: 'open', title: '· 排队中' },
  { status: 'done', title: '✅ 最近完成' },
]
const RUNNER_TEXT: Record<string, string> = {
  running: '在跑',
  needs_you: '在等你',
  blocked: '卡住了',
  done_recently: '刚做完',
  idle: '空闲',
  offline: '电脑没在线',
}

const md = (s: string) => s.replace(/\*\*|`/g, '')

function Links({ t }: { t: BridgeTask }) {
  const items: [string, string | undefined][] = [
    ['报告', t.links.report],
    ['PR', t.links.pr],
    ['预览', t.links.preview],
    ['Issue', t.links.issue],
  ]
  const shown = items.filter(([, u]) => u)
  if (!shown.length) return null
  return (
    <div className="lv-br-links">
      {shown.map(([label, u]) => (
        <a key={label} href={u} target="_blank" rel="noreferrer">
          {label} ↗
        </a>
      ))}
    </div>
  )
}

function Reply({ t, sent, onSent }: { t: BridgeTask; sent: BridgeMsg[]; onSent: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function send() {
    if (!text.trim() || busy) return
    setBusy(true)
    setErr(null)
    try {
      const r = await fetch('/api/live/bridge/msg', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tid: t.id, text }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || `出错了（${r.status}）`)
      setText('')
      onSent()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '没发出去，再试一次')
    } finally {
      setBusy(false)
    }
  }
  const waiting = t.status === 'needs_jason'
  return (
    <div className="lv-br-reply">
      {sent.slice(0, 3).map((m) => (
        <div key={m.id} className="lv-br-sent">
          <span>{m.text}</span>
          <small>{m.delivered ? (waiting ? '已送到电脑，runner 会接着做 ✓' : '已送到，它会读到 ✓') : '等电脑来取（一分钟内）…'}</small>
        </div>
      ))}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={waiting ? '直接回答，runner 会拿它当你的回复接着做' : '给正在干活的 Claude Code 留句话'}
        rows={waiting ? 3 : 2}
        maxLength={2000}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send()
        }}
      />
      <div className="lv-br-row">
        {err && <span className="lv-br-err">{err}</span>}
        <span style={{ flex: 1 }} />
        <button className="lv-br-btn primary" disabled={busy || !text.trim()} onClick={send}>
          {busy ? '发送中…' : waiting ? '回复' : '留言'}
        </button>
      </div>
    </div>
  )
}

function Card({ t, open, msgs, onToggle, onSent, runner }: { t: BridgeTask; open: boolean; msgs: BridgeMsg[]; onToggle: () => void; onSent: () => void; runner: RunnerStatus | null }) {
  const running = t.status === 'in_progress'
  const live = running && runner?.task?.id === t.id && runner.state === 'running' ? runner : null
  const canReply = t.status === 'needs_jason' || running
  return (
    <li className="lv-br-card" data-status={t.status} id={`bridge-${t.id}`}>
      <button className="lv-br-head" onClick={onToggle} aria-expanded={open}>
        <span className="lv-br-id">{t.id}</span>
        <span className="lv-br-title">{t.title}</span>
        <span className="lv-br-chev">{open ? '▾' : '▸'}</span>
      </button>
      {live ? (
        <p className="lv-br-lead">
          {live.step ? `(${live.step}) ` : ''}
          {live.stage}
        </p>
      ) : (
        t.lead && <p className={`lv-br-lead${t.status === 'needs_jason' ? ' ask' : ''}`}>{md(t.lead)}</p>
      )}
      {open && (
        <>
          {!!t.questions.length && (
            <>
              <h4>{t.status === 'needs_manager' ? '问总管的' : '还要你决定'}</h4>
              <ul className="lv-br-ul">
                {t.questions.map((q, i) => (
                  <li key={i}>{md(q)}</li>
                ))}
              </ul>
            </>
          )}
          {!!t.summary.length && (
            <>
              <h4>汇报</h4>
              {t.summary.map((s, i) => (
                <p key={i} className="lv-br-p">
                  {md(s)}
                </p>
              ))}
            </>
          )}
          {!!t.progress.length && (
            <>
              <h4>进度</h4>
              <ul className="lv-br-ul small">
                {t.progress.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </>
          )}
          <Links t={t} />
          {canReply && <Reply t={t} sent={msgs} onSent={onSent} />}
        </>
      )}
    </li>
  )
}

function LeadsTab({ v }: { v: BridgeView }) {
  const leads = v.snapshot?.leads
  if (!leads) return <p className="lv-br-empty">还没有线索。</p>
  const h = leads.header
  return (
    <div className="lv-br-leads">
      <p className="lv-br-p">
        <b>{leads.date}</b> · {md(leads.headline)}
      </p>
      {!!leads.picks.length && (
        <>
          <h4>首选</h4>
          <ol className="lv-br-ul">
            {leads.picks.map((p, i) => (
              <li key={i}>{md(p)}</li>
            ))}
          </ol>
        </>
      )}
      <ul className="lv-br-list">
        {leads.rows.map((r, i) => (
          <li key={i} className="lv-br-card">
            <div className="lv-br-head static">
              <span className="lv-br-id">{r.cells[0] || i + 1}</span>
              <span className="lv-br-title">{md(r.cells[1] ?? '')}</span>
            </div>
            <dl className="lv-br-dl">
              {r.cells.slice(2, -1).map((c, j) => (
                <div key={j}>
                  <dt>{h[j + 2] ?? ''}</dt>
                  <dd>{md(c)}</dd>
                </div>
              ))}
            </dl>
            {!!r.links.length && (
              <div className="lv-br-links">
                {r.links.map((l) => (
                  <a key={l.url} href={l.url} target="_blank" rel="noreferrer">
                    {l.text} ↗
                  </a>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function BridgePanel({ focus, view, onClose, reload }: { focus: string; view: BridgeView | null; onClose: () => void; reload: () => Promise<void> }) {
  const [tab, setTab] = useState<'tasks' | 'leads'>(focus === 'leads' ? 'leads' : 'tasks')
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set(/^\d+$/.test(focus) ? [focus] : []))
  const [switching, setSwitching] = useState(false)
  const scrolled = useRef(false)

  useEffect(() => {
    const t = setInterval(() => void reload(), 15_000)
    return () => clearInterval(t)
  }, [reload])

  const tasks = view?.snapshot?.tasks ?? []
  // needs_jason opens by itself: the question and the reply box are what Jason came for
  useEffect(() => {
    if (!tasks.length) return
    setOpenIds((s) => {
      const n = new Set(s)
      for (const t of tasks) if (t.status === 'needs_jason') n.add(t.id)
      return n
    })
  }, [tasks.length]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (scrolled.current || !/^\d+$/.test(focus) || !tasks.length) return
    scrolled.current = true
    requestAnimationFrame(() => document.getElementById(`bridge-${focus}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }, [focus, tasks.length])

  const toggle = useCallback((id: string) => setOpenIds((s) => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  }), [])

  const r = view?.runner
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

  const runnerLine = r ? `runner ${r.paused ? '已暂停' : RUNNER_TEXT[r.state] ?? r.state}${r.task && r.state === 'running' ? ` · ${r.task.id}` : ''}` : 'runner 还没连上'
  const pendingSwitch = view?.command ? (view.command.cmd === 'pause' ? '（暂停中，等电脑来取…）' : '（继续，等电脑来取…）') : ''

  return (
    <aside className="lv-panel lv-br" style={{ ['--accent' as string]: '#9b7ad1' }} aria-label="任务">
      <div className="lv-panel-head">
        <span className="lv-avatar">📋</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>任务</h2>
          <p>
            {runnerLine}
            {pendingSwitch}
          </p>
        </div>
        <button className={`lv-br-btn${paused ? ' primary' : ''}`} disabled={switching || !r} onClick={pause} title={paused ? '继续接任务' : '暂停：做完手上这个就不再接新任务'}>
          {paused ? '▶ 继续' : '⏸ 暂停'}
        </button>
        <button className="lv-x" onClick={onClose} aria-label="关闭">
          ✕
        </button>
      </div>

      <div className="lv-br-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'tasks'} className={tab === 'tasks' ? 'on' : ''} onClick={() => setTab('tasks')}>
          任务 {tasks.filter((t) => t.status !== 'done').length}
        </button>
        <button role="tab" aria-selected={tab === 'leads'} className={tab === 'leads' ? 'on' : ''} onClick={() => setTab('leads')}>
          线索 {view?.snapshot?.leads?.rows.length ?? 0}
        </button>
      </div>

      {!view ? (
        <p className="lv-br-empty">正在打开…</p>
      ) : !view.snapshot ? (
        <p className="lv-br-empty">电脑还没把任务板送过来（tools/runner/office.py）。</p>
      ) : tab === 'leads' ? (
        <LeadsTab v={view} />
      ) : (
        GROUPS.map((g) => {
          const mine = tasks.filter((t) => t.status === g.status)
          if (!mine.length) return null
          return (
            <section key={g.status}>
              <h3>
                {g.title} · {mine.length}
              </h3>
              <ul className="lv-br-list">
                {mine.map((t) => (
                  <Card
                    key={t.id}
                    t={t}
                    runner={r ?? null}
                    open={openIds.has(t.id)}
                    msgs={view.messages.filter((m) => m.tid === t.id)}
                    onToggle={() => toggle(t.id)}
                    onSent={() => void reload()}
                  />
                ))}
              </ul>
            </section>
          )
        })
      )}
      {view?.snapshot && (
        <p className="lv-br-foot">
          电脑 {new Date(view.snapshot.received).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} 更新 · GitHub issue 照常可用
        </p>
      )}
    </aside>
  )
}
