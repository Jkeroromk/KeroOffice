'use client'

// 会议室 (Jason 12-06: "类似游戏一样可以有个专门会议室聊天框，每个 agent 都可以参与类似群聊，根据不同的职位做出不同的提问").
//
// One group chat, hosted by 小橘, built only from real things:
//   · 小橘's morning brief (data.brief)
//   · what each animal is waiting on Jason for, in its own words: every room's 等你处理 items. Each comes with buttons
//     that open the real thing (draft, room). Nothing is done for Jason from here: a button opens, it never approves.
//   · the conversation: Jason writes "@墨白 …" (or nothing: 小橘 answers) and it becomes a task for that animal
//     (POST /api/live/tasks, the same as the task box in its room); the animal's answer comes back as its message.
// Quiet on purpose: animals only speak when they need Jason or answer him; the rest stays in each room's 动态.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { TEAMS, type LiveData, type LiveTask, type TeamId } from '@/lib/live/teams'
import { Face, onDuty } from './TeamRail'
import { getLang, t as tr, tx, useLang } from '@/lib/live/i18n'

type Frame = 'working' | 'waiting' | 'done' | 'idle' | 'sleeping' | 'error'
type Btn = { label: string; primary?: boolean; run: () => void }
type Msg =
  | { kind: 'sys'; key: string; text: string }
  | { kind: 'animal'; key: string; team: TeamId; text: string; frame: Frame; buttons?: Btn[]; typing?: boolean; at?: string }
  | { kind: 'me'; key: string; to: TeamId; text: string; at?: string }

const ROLE: Record<TeamId, string> = {
  boss: '总管',
  mail: '收件台',
  ops: '运维',
  dev: '开发',
  art: '美术',
  biz: '接单',
  lock: 'Kero Lock',
  school: '学校',
  home: '家',
  money: '钱和车',
}
const team = (id: TeamId) => TEAMS.find((t) => t.id === id)!
/** "@墨白 这周要交什么" → school; no @ (or @全员) → 小橘 */
function parseTarget(text: string, fallback: TeamId): { to: TeamId; body: string } {
  const m = text.match(/^\s*@(\S+)\s*/)
  if (!m) return { to: fallback, body: text.trim() }
  if (m[1] === '全员' || m[1].toLowerCase() === 'all') return { to: 'boss', body: text.slice(m[0].length).trim() }
  const t = TEAMS.find((x) => x.char === m[1] || x.name === m[1] || tr(x.char).toLowerCase() === m[1].toLowerCase())
  return t ? { to: t.id, body: text.slice(m[0].length).trim() } : { to: fallback, body: text.trim() }
}
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString(getLang() === 'en' ? 'en-US' : 'zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })

export function MeetingRoom({
  data,
  onClose,
  onOpenTeam,
  onOpenHref,
  onBusy,
  onChanged,
}: {
  data: LiveData | null
  onClose: () => void
  onOpenTeam: (id: TeamId) => void
  onOpenHref: (href: string) => void
  onBusy: (team: TeamId, busy: boolean) => void
  onChanged: () => void
}) {
  const lang = useLang()
  const [tasks, setTasks] = useState<LiveTask[]>([])
  const [text, setText] = useState('')
  const [to, setTo] = useState<TeamId>('boss')
  const [sending, setSending] = useState<{ to: TeamId; text: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const feedRef = useRef<HTMLDivElement>(null)

  const loadTasks = useCallback(async () => {
    try {
      const r = await fetch('/api/live/tasks', { cache: 'no-store' })
      if (!r.ok) return
      const j = await r.json()
      if (Array.isArray(j?.tasks)) setTasks(j.tasks)
    } catch {}
  }, [])
  useEffect(() => {
    void loadTasks()
    const t = setInterval(loadTasks, 8_000)
    return () => clearInterval(t)
  }, [loadTasks])

  const send = async (raw: string) => {
    const { to: target, body } = parseTarget(raw, to)
    if (!body || sending) return
    setSending({ to: target, text: body })
    setText('')
    setErr(null)
    onBusy(target, true)
    try {
      const r = await fetch('/api/live/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ team: target, text: body }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j?.error || tr('没发出去'))
      await loadTasks()
    } catch (e) {
      setErr(e instanceof Error ? e.message : tr('没发出去，再试一次'))
      setText(raw)
    } finally {
      onBusy(target, false)
      setSending(null)
      onChanged()
    }
  }

  const msgs = useMemo<Msg[]>(() => {
    const out: Msg[] = []
    out.push({ kind: 'sys', key: 'open', text: `${tr('今天')} · ${new Date().toLocaleDateString(lang === 'en' ? 'en-US' : 'zh-CN', { month: lang === 'en' ? 'short' : 'numeric', day: 'numeric', weekday: 'short' })}` })
    if (data?.brief?.push) {
      out.push({ kind: 'animal', key: 'brief', team: 'boss', frame: 'done', text: `☀️ ${tr('早报：')}${data.brief.push}${data.brief.text ? `\n${data.brief.text}` : ''}`, at: hhmm(data.brief.at) })
    }
    // what each animal needs from Jason, in its own words
    const asks: Msg[] = []
    for (const lt of data?.teams ?? []) {
      if (!lt.pending.length) continue
      const first = lt.pending[0]
      const more = lt.pending.length > 1 ? tr('（还有 {n} 件）', { n: lt.pending.length - 1 }) : ''
      const btns: Btn[] = []
      if (first.href) btns.push({ label: tr('看看'), primary: true, run: () => onOpenHref(first.href!) })
      btns.push({ label: lt.pending.length > 1 ? tr('全部') : tr('去房间'), run: () => onOpenTeam(lt.id) })
      asks.push({ kind: 'animal', key: `p-${lt.id}`, team: lt.id, frame: 'waiting', text: `${tx(first.title)}${first.sub ? ` · ${tx(first.sub)}` : ''}${more}`, buttons: btns })
    }
    // the conversation: Jason's asks and the answers, oldest first
    const convo = [...tasks].sort((a, b) => a.at.localeCompare(b.at)).slice(-12)
    if (convo.length) out.push({ kind: 'sys', key: 'talk', text: tr('最近的对话') })
    for (const k of convo) {
      out.push({ kind: 'me', key: `q-${k.id}`, to: k.team, text: k.text, at: hhmm(k.at) })
      if (k.status === 'working' && k.queued && !data?.engine)
        out.push({ kind: 'animal', key: `a-${k.id}`, team: k.team, frame: 'idle', text: tr('记下了，等你电脑上的 Claude 开了我就办。') })
      else if (k.status === 'working') out.push({ kind: 'animal', key: `a-${k.id}`, team: k.team, frame: 'working', text: '', typing: true })
      else
        out.push({
          kind: 'animal',
          key: `a-${k.id}`,
          team: k.team,
          frame: k.status === 'done' ? 'done' : k.status === 'failed' ? 'error' : 'idle',
          text: k.reply || (k.status === 'failed' ? tr('这次没办成，再问我一次试试？') : tr('我先记下了。')),
        })
    }
    if (asks.length) {
      out.push({ kind: 'sys', key: 'now', text: tr('现在') })
      out.push({ kind: 'animal', key: 'host', team: 'boss', frame: 'idle', text: tr('有 {n} 件要你拍板，其他的我都盯着。大家按顺序说～', { n: asks.length }) })
      out.push(...asks)
    } else {
      out.push({ kind: 'sys', key: 'now', text: tr('现在') })
      out.push({ kind: 'animal', key: 'host', team: 'boss', frame: 'done', text: tr('今天没有要你拍板的事，大家各忙各的。有事 @ 谁就行～') })
    }
    if (sending) {
      out.push({ kind: 'me', key: 'sending', to: sending.to, text: sending.text })
      out.push({ kind: 'animal', key: 'sending-a', team: sending.to, frame: 'working', text: '', typing: true })
    }
    return out
  }, [data, tasks, sending, onOpenHref, onOpenTeam, lang])

  // keep the newest message in view
  useEffect(() => {
    const el = feedRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [msgs.length])

  const seats = TEAMS.filter((t) => onDuty(t.id))
  const away = TEAMS.filter((t) => !onDuty(t.id))
  return (
    <aside className="lv-panel lv-mr" aria-label={tr('会议室')}>
      <div className="lv-mr-head">
        <span className="lv-mr-room" aria-hidden="true">🪑</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>{tr('会议室')}</h2>
          <p>
            {tr('小橘主持 · {n} 位在场', { n: seats.length })} · {data?.engine ? tr('🧠 用你的 Claude') : tr('💤 你的 Claude 没开，说的事先排着')}
          </p>
        </div>
        <button className="lv-x" onClick={onClose} aria-label={tr('离开会议室')}>
          ✕
        </button>
      </div>
      <div className="lv-mr-seats">
        {[...seats, ...away].map((t) => (
          <button key={t.id} className={`lv-mr-seat${onDuty(t.id) ? '' : ' off'}${to === t.id ? ' on' : ''}`} onClick={() => setTo(t.id)} title={`@${tr(t.char)}`} style={{ ['--accent' as string]: t.colors.accent }}>
            <Face animal={t.animal} frame={onDuty(t.id) ? 'idle' : 'sleeping'} size={34} />
            {onDuty(t.id) && <i className="live" />}
            <span>{tr(t.char)}</span>
          </button>
        ))}
      </div>

      <div className="lv-mr-feed" ref={feedRef}>
        {msgs.map((m) =>
          m.kind === 'sys' ? (
            <div key={m.key} className="lv-mr-sys">
              {m.text}
            </div>
          ) : m.kind === 'me' ? (
            <div key={m.key} className="lv-mr-msg me">
              <div className="lv-mr-bub">
                <b className="at">@{tr(team(m.to).char)}</b> {m.text}
              </div>
            </div>
          ) : (
            <div key={m.key} className="lv-mr-msg" style={{ ['--accent' as string]: team(m.team).colors.accent }}>
              <button className="lv-mr-face" onClick={() => onOpenTeam(m.team)} aria-label={tr('打开{who}的房间', { who: tr(team(m.team).char) })}>
                <Face animal={team(m.team).animal} frame={m.frame} size={32} />
              </button>
              <div style={{ minWidth: 0 }}>
                <div className="lv-mr-who">
                  {tr(team(m.team).char)} <em>{tr(ROLE[m.team])}</em>
                  {m.at && <small>{m.at}</small>}
                </div>
                <div className="lv-mr-bub">
                  {m.typing ? (
                    <span className="lv-dots on" aria-label={tr('正在想')}>
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : (
                    m.text
                  )}
                  {!!m.buttons?.length && (
                    <div className="lv-mr-btns">
                      {m.buttons.map((b) => (
                        <button key={b.label} className={b.primary ? 'y' : ''} onClick={b.run}>
                          {b.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ),
        )}
      </div>

      <form
        className="lv-mr-input"
        onSubmit={(e) => {
          e.preventDefault()
          void send(text)
        }}
      >
        {err && <p className="lv-task-err">{err}</p>}
        <div className="lv-mr-box">
          <button type="button" className="lv-mr-to" onClick={() => setTo('boss')} title={tr('发给谁（点头像换人）')}>
            @{tr(team(to).char)}
          </button>
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={to === 'boss' ? tr('在会议室说点什么…') : tr('问{who}…', { who: tr(team(to).char) })} enterKeyHint="send" />
          <button type="submit" className="lv-mr-send" disabled={!text.trim() || !!sending} aria-label={tr('发送')}>
            ➤
          </button>
        </div>
      </form>
    </aside>
  )
}
