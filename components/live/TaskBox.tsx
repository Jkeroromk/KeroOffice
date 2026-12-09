'use client'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LiveTask, TeamDef, TeamId } from '@/lib/live/teams'
import { t as tr, tx, useLang } from '@/lib/live/i18n'

// The "give this animal a task" box in a room panel: an input, a few example
// asks, and what happened to earlier tasks. See lib/live/tasks.ts for what an
// animal can really do today (read its room's mail and answer).

const IDEAS: Record<TeamId, string[]> = {
  mail: ['今天有哪些邮件要我处理？', '这周有什么重要的事别漏了？', '帮我找最近的验证码或订单邮件'],
  boss: ['这周有什么重要的事别漏了？', '今天有哪些邮件要我处理？'],
  ops: [],
  art: [],
  biz: [],
  school: ['这周有什么要交的？', '学校最近发了什么重要通知？'],
  home: [],
  lock: ['最近用户都在反馈什么？', 'Apple 审核那边有新消息吗？'],
  dev: ['GitHub / Vercel 最近有报错邮件吗？', '汇总一下这周的开发通知'],
  money: ['这个月还有哪些要交的？', '最近有什么预约？'],
}

const STATUS: Record<LiveTask['status'], string> = { working: '办理中', done: '办好了', waiting: '先记着', failed: '没成功' }

const when = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.round(m / 60)} 小时前` : `${Math.round(m / 1440)} 天前`
}

export function TaskBox({ team, onBusy, onChanged, engine = false }: { team: TeamDef; onBusy: (busy: boolean) => void; onChanged: () => void; engine?: boolean }) {
  useLang()
  const [tasks, setTasks] = useState<LiveTask[] | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState<string | null>(null) // the text being worked on
  const [error, setError] = useState<string | null>(null)
  const [acting, setActing] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const alive = useRef(true)

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/live/tasks?team=${team.id}`, { cache: 'no-store' })
      if (!r.ok) throw new Error(String(r.status))
      const j = await r.json()
      if (alive.current) setTasks(j.tasks ?? [])
    } catch {
      if (alive.current) setTasks((t) => t ?? [])
    }
  }, [team.id])

  useEffect(() => {
    alive.current = true
    setTasks(null)
    setText('')
    setError(null)
    void load()
    return () => {
      alive.current = false
    }
  }, [load])

  // a task on Jason's own Claude (engine/) answers a little later: look again while one is still being worked on
  const pending = !!tasks?.some((k) => k.status === 'working')
  useEffect(() => {
    if (!pending) return
    // while the PC is off nothing will change soon: look rarely
    const t = setInterval(() => void load(), engine ? 8000 : 60_000)
    return () => clearInterval(t)
  }, [pending, load, engine])

  const send = async (raw: string) => {
    const t = raw.trim()
    if (!t || sending) return
    setSending(t)
    setError(null)
    setText('')
    onBusy(true)
    try {
      const r = await fetch('/api/live/tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ team: team.id, text: t }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j?.error || tr('没发出去'))
      if (alive.current && j.task) setTasks((list) => [j.task, ...(list ?? []).filter((x) => x.id !== j.task.id)])
    } catch (e) {
      if (alive.current) {
        setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : tr('没发出去，检查网络再试一次'))
        setText(t)
        void load()
      }
    } finally {
      onBusy(false)
      onChanged()
      if (alive.current) setSending(null)
    }
  }

  const act = async (id: string, kind: 'done' | 'retry' | 'delete') => {
    if (acting) return
    setActing(id)
    if (kind === 'retry') onBusy(true)
    try {
      const r =
        kind === 'delete'
          ? await fetch(`/api/live/tasks/${id}`, { method: 'DELETE' })
          : await fetch(`/api/live/tasks/${id}`, {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(kind === 'done' ? { status: 'done' } : { retry: true }),
            })
      if (!r.ok) throw new Error()
      const j = await r.json().catch(() => ({}))
      if (!alive.current) return
      setTasks((list) => (kind === 'delete' ? (list ?? []).filter((x) => x.id !== id) : (list ?? []).map((x) => (x.id === id && j.task ? j.task : x))))
    } catch {
      if (alive.current) setError(tr('没成功，再试一次'))
    } finally {
      if (kind === 'retry') onBusy(false)
      onChanged()
      if (alive.current) setActing(null)
    }
  }

  const ideas = IDEAS[team.id]
  const who = tr(team.char)
  return (
    <section className="lv-task">
      <h3>📝 {tr('给{who}布置任务', { who })}</h3>
      <form
        className="lv-task-form"
        onSubmit={(e) => {
          e.preventDefault()
          void send(text)
        }}
      >
        <textarea
          ref={box}
          value={text}
          rows={2}
          maxLength={500}
          placeholder={tr('想让{who}做什么？', { who })}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send(text)
            }
          }}
        />
        <button type="submit" disabled={!text.trim() || !!sending} aria-label={tr('交给它')}>
          {sending ? '…' : tr('交给它')}
        </button>
      </form>
      {!!ideas.length && !sending && (
        <div className="lv-task-ideas">
          {ideas.map((s) => (
            <button key={s} type="button" onClick={() => void send(tr(s))}>
              {tr(s)}
            </button>
          ))}
        </div>
      )}
      <p className="lv-task-note">
        {engine ? (
          `🧠 ${tr('{who}用你电脑上的 Claude 想事情', { who })}`
        ) : (
          <>
            💤 {tr('你电脑上的 Claude 没开：交代的事先排着，开了就接着办')} · <Link href="/engine">{tr('连接我的引擎')}</Link>
          </>
        )}
      </p>
      {!ideas.length && <p className="lv-task-note">{tr('{who}还没接上数据源，现在交代的事会先替你记着。', { who })}</p>}
      {error && <p className="lv-task-err">{error}</p>}

      <ul className="lv-task-list">
        {sending && (
          <li data-status="working">
            <div className="q">{sending}</div>
            <div className="st">
              <span className="chip">
                {tr('办理中')} <span className="lv-dots on" aria-hidden="true"><i /><i /><i /></span>
              </span>
            </div>
          </li>
        )}
        {(tasks ?? []).map((k) => (
          <li key={k.id} data-status={k.status}>
            <div className="q">{k.text}</div>
            {k.reply && <div className="a">{k.reply}</div>}
            <div className="st">
              <span className="chip">{k.queued ? tr('排队中') : tr(STATUS[k.status])}</span>
              <span className="at">
                {tx(when(k.at))}
                {k.model ? ` · ${k.model.startsWith('Claude') ? k.model : tr('旧模型')}` : ''}
              </span>
              <span style={{ flex: 1 }} />
              {k.status === 'waiting' && (
                <button type="button" disabled={acting === k.id} onClick={() => void act(k.id, 'done')}>
                  {tr('已完成')}
                </button>
              )}
              {(k.status === 'failed' || k.status === 'waiting') && (
                <button type="button" disabled={acting === k.id} onClick={() => void act(k.id, 'retry')}>
                  {acting === k.id ? '…' : tr('再试')}
                </button>
              )}
              <button type="button" disabled={acting === k.id} onClick={() => void act(k.id, 'delete')} aria-label={tr('删除这条任务')}>
                {tr('删除')}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {tasks && !tasks.length && !sending && <p className="lv-task-note">{tr('还没给{who}布置过任务。', { who })}</p>}
    </section>
  )
}
