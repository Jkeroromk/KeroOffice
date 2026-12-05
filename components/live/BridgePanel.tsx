'use client'

// Kero-Bridge pieces for the 任务 panel (TasksPanel.tsx, lib/live/bridge.ts): a Kero-Bridge task card (its question,
// report, progress and the reply box), today's leads, and the data fetch. Replaces the GitHub issues for Jason; they keep
// working as a fallback.
import { useState } from 'react'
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

export const RUNNER_TEXT: Record<string, string> = {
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

export function Card({ t, open, msgs, onToggle, onSent, runner, face }: { t: BridgeTask; open: boolean; msgs: BridgeMsg[]; onToggle: () => void; onSent: () => void; runner: RunnerStatus | null; face?: React.ReactNode }) {
  const running = t.status === 'in_progress'
  const live = running && runner?.task?.id === t.id && runner.state === 'running' ? runner : null
  const canReply = t.status === 'needs_jason' || running
  return (
    <li className="lv-br-card" data-status={t.status} id={`bridge-${t.id}`}>
      <button className="lv-br-head" onClick={onToggle} aria-expanded={open}>
        {face}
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

export function LeadsTab({ v }: { v: BridgeView }) {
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
