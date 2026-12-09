'use client'

// 课表 in the 日程 tab (lib/school/classes.ts). Two small views, both inside the tab, no new entry:
//  · ClassesSheet — the weekly classes (add / change / remove), a one-off extra class, and 「接上家里的 Luna」:
//    a home key whose calendar address goes into Home Assistant (Remote Calendar), so Luna (豆豆) can read the
//    day's classes in the morning briefing and wake Jason before the first one.
//  · ClassOnce — one meeting, tapped in the day list: 停这一次 / 改这一次 / 恢复原样.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CalEvent } from '@/lib/live/calendar'
import { getLang, t as tr, useLang } from '@/lib/live/i18n'

type Found = { title: string; location: string | null; weekdays: number[]; start: string; end: string; from: string | null; until: string | null; pick: boolean }
type ClassDef = { id: string; title: string; location: string | null; weekdays: number[]; start: string; end: string; from: string | null; until: string | null }

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六']
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]
const EMPTY = { title: '', location: '', weekdays: [] as number[], start: '09:00', end: '10:15', from: '', until: '' }

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; j: any }> {
  const r = await fetch(url, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
  return { ok: r.ok, j: await r.json().catch(() => ({})) }
}

const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const wd = (d: number) => (getLang() === 'en' ? WEEKDAY_EN[d] : WEEKDAY[d])
const days = (w: number[]) => WEEK_ORDER.filter((d) => w.includes(d)).map((d) => (getLang() === 'en' ? WEEKDAY_EN[d] : `周${WEEKDAY[d]}`)).join(getLang() === 'en' ? ', ' : '、')

export function ClassesSheet({ onClose, onChanged, today }: { onClose: () => void; onChanged: () => void; today: string }) {
  useLang()
  const [list, setList] = useState<ClassDef[] | null>(null)
  const [edit, setEdit] = useState<string | 'new' | null>(null)
  const [f, setF] = useState(EMPTY)
  const [extra, setExtra] = useState<{ date: string; title: string; start: string; end: string; location: string } | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [feed, setFeed] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [found, setFound] = useState<{ list: Found[]; note: string } | null>(null)
  const [reading, setReading] = useState(false)
  const picker = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const { ok, j } = await send('/api/school/classes', 'GET')
    if (!ok) return setErr(j.error ?? tr('课表暂时读不到'))
    setList(j.classes)
  }, [])
  useEffect(() => void load(), [load])

  const open = (k: ClassDef | null) => {
    setErr('')
    setExtra(null)
    setEdit(k ? k.id : 'new')
    setF(k ? { title: k.title, location: k.location ?? '', weekdays: k.weekdays, start: k.start, end: k.end, from: k.from ?? '', until: k.until ?? '' } : EMPTY)
  }

  async function save() {
    setBusy(true)
    setErr('')
    const body = { ...f, location: f.location || null, from: f.from || null, until: f.until || null }
    const { ok, j } = edit === 'new' ? await send('/api/school/classes', 'POST', body) : await send(`/api/school/classes/${encodeURIComponent(edit!)}`, 'PUT', body)
    setBusy(false)
    if (!ok) return setErr(j.error ?? tr('没存上，再试一次'))
    setEdit(null)
    await load()
    onChanged()
  }

  async function remove(k: ClassDef) {
    if (!confirm(tr('删掉「{name}」？它每一周的课和单日改动都会一起删掉。', { name: k.title }))) return
    const { ok } = await send(`/api/school/classes/${encodeURIComponent(k.id)}`, 'DELETE')
    if (!ok) return setErr(tr('没删掉，再试一次'))
    setEdit(null)
    await load()
    onChanged()
  }

  async function addExtra() {
    if (!extra) return
    setBusy(true)
    setErr('')
    const { ok, j } = await send('/api/school/changes', 'POST', { kind: 'extra', ...extra, location: extra.location || null })
    setBusy(false)
    if (!ok) return setErr(j.error ?? tr('没加上，再试一次'))
    setExtra(null)
    onChanged()
  }

  async function connectLuna() {
    if (!confirm(tr('做一把给家里 Home Assistant 用的钥匙？它只能读你的课表。旧的那把可以在「连接我的引擎」页撤掉。'))) return
    setBusy(true)
    setErr('')
    const { ok, j } = await send('/api/engine-keys', 'POST', { scope: 'home', name: '家里的 Luna（课表）' })
    setBusy(false)
    if (!ok) return setErr(j.error ?? tr('钥匙没做成，再试一次'))
    setFeed(`${window.location.origin}/api/home/classes.ics?key=${j.token}`)
    setCopied(false)
  }

  // 上传课表: a screenshot, PDF or .ics → the classes found, to tick before they are added (lib/school/import.ts).
  async function upload(file: File) {
    setErr('')
    setEdit(null)
    setExtra(null)
    setFound(null)
    setReading(true)
    const body = new FormData()
    body.append('file', file)
    const r = await fetch('/api/school/classes/import', { method: 'POST', body }).catch(() => null)
    const j = r ? await r.json().catch(() => ({})) : {}
    setReading(false)
    if (!r?.ok || !Array.isArray(j.classes)) return setErr(j.error ?? tr('没读出来，再试一次'))
    const have = new Set((list ?? []).map((k) => `${k.title}|${k.start}|${k.weekdays.join()}`))
    setFound({ list: j.classes.map((c: Omit<Found, 'pick'>) => ({ ...c, pick: !have.has(`${c.title}|${c.start}|${c.weekdays.join()}`) })), note: j.note ?? '' })
  }

  async function addFound() {
    if (!found) return
    setBusy(true)
    setErr('')
    let added = 0
    const left: Found[] = []
    let why = ''
    for (const c of found.list) {
      if (!c.pick) continue
      const { pick: _, ...body } = c
      const { ok, j } = await send('/api/school/classes', 'POST', body)
      if (ok) added++
      else (left.push(c), (why ||= j.error ?? ''))
    }
    setBusy(false)
    setFound(left.length ? { list: left, note: '' } : null)
    if (left.length) setErr(tr('加上了 {n} 门，{m} 门没加上', { n: added, m: left.length }) + (why ? `：${why}` : ''))
    await load()
    onChanged()
  }

  const toggle = (d: number) => setF((x) => ({ ...x, weekdays: x.weekdays.includes(d) ? x.weekdays.filter((y) => y !== d) : [...x.weekdays, d] }))

  return (
    <div className="lv-cls">
      <div className="lv-cal-nav">
        <button onClick={onClose} aria-label={tr('回到日程')}>
          ‹
        </button>
        <span>{tr('课表')}</span>
        <button onClick={() => open(null)} aria-label={tr('加一门课')} title={tr('加一门课')}>
          ＋
        </button>
      </div>

      {err && <p className="lv-br-err lv-tk-err">{err}</p>}

      <input
        ref={picker}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.ics,text/calendar"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void upload(file)
        }}
      />
      {!found && (
        <button className="lv-cls-up" disabled={reading} onClick={() => picker.current?.click()}>
          <b>{reading ? tr('墨白在看你的课表…') : tr('上传课表')}</b>
          <span>{reading ? tr('一般十几秒') : tr('学校网站的课表截图、PDF 或 .ics 日历都行，墨白帮你填')}</span>
        </button>
      )}

      {found && (
        <div className="lv-cls-form">
          <b className="lv-cls-found-h">{tr('墨白找到 {n} 门课，勾掉不对的', { n: found.list.length })}</b>
          {found.note && <p className="lv-cal-hint">{found.note}</p>}
          <ul className="lv-cls-found">
            {found.list.map((c, i) => (
              <li key={i}>
                <label>
                  <input type="checkbox" checked={c.pick} onChange={() => setFound({ ...found, list: found.list.map((x, j) => (j === i ? { ...x, pick: !x.pick } : x)) })} />
                  <span>
                    <b>{c.title}</b>
                    <span>{[days(c.weekdays), `${c.start}–${c.end}`, c.location, c.from && c.until ? `${c.from} – ${c.until}` : null].filter(Boolean).join(' · ')}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="lv-cls-row">
            <span />
            <button onClick={() => setFound(null)}>{tr('算了')}</button>
            <button className="go" disabled={busy || !found.list.some((c) => c.pick)} onClick={() => void addFound()}>
              {tr('加进课表（{n}）', { n: found.list.filter((c) => c.pick).length })}
            </button>
          </div>
          <p className="lv-cal-hint">{tr('加进去以后点每门课还能再改。')}</p>
        </div>
      )}

      {edit && (
        <div className="lv-cls-form">
          <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={tr('课名，比如 CS 101')} maxLength={80} autoFocus />
          <input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder={tr('教室（可以不填）')} maxLength={80} />
          <div className="lv-cls-days" role="group" aria-label={tr('每周哪几天')}>
            {WEEK_ORDER.map((d) => (
              <button key={d} className={f.weekdays.includes(d) ? 'on' : ''} onClick={() => toggle(d)} aria-pressed={f.weekdays.includes(d)}>
                {wd(d)}
              </button>
            ))}
          </div>
          <label>
            {tr('上课')} <input type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
            {tr('下课')} <input type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />
          </label>
          <label>
            {tr('学期')} <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />{tr('到')}
            <input type="date" value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} />
          </label>
          <div className="lv-cls-row">
            {edit !== 'new' && (
              <button className="danger" onClick={() => void remove(list!.find((k) => k.id === edit)!)}>
                {tr('删掉')}
              </button>
            )}
            <span />
            <button onClick={() => setEdit(null)}>{tr('算了')}</button>
            <button className="go" disabled={busy} onClick={() => void save()}>
              {edit === 'new' ? tr('加上') : tr('保存')}
            </button>
          </div>
        </div>
      )}

      {list === null ? (
        <p className="lv-br-empty lv-tk-empty">{tr('正在打开…')}</p>
      ) : list.length === 0 && (edit || found) ? null : list.length === 0 ? (
        <p className="lv-br-empty lv-tk-empty">{tr('还没有课。上传一张课表截图最快，或者点右上角 ＋ 一门一门加。')}</p>
      ) : (
        <ul className="lv-cal-list">
          {list.map((k) => (
            <li key={k.id} className="lv-cal-ev">
              <button onClick={() => open(k)}>
                <span className="lv-cal-t">{k.start}</span>
                <span className="lv-cal-tx">
                  <b>{k.title}</b>
                  <span>{[days(k.weekdays), `${k.start}–${k.end}`, k.location].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="lv-cal-chip">{tr('改')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {extra ? (
        <div className="lv-cls-form">
          <input value={extra.title} onChange={(e) => setExtra({ ...extra, title: e.target.value })} placeholder={tr('临时加的课，比如 补课 / 考试')} maxLength={80} autoFocus />
          <input value={extra.location} onChange={(e) => setExtra({ ...extra, location: e.target.value })} placeholder={tr('教室（可以不填）')} maxLength={80} />
          <label>
            {tr('日期')} <input type="date" value={extra.date} onChange={(e) => setExtra({ ...extra, date: e.target.value })} />
          </label>
          <label>
            {tr('上课')} <input type="time" value={extra.start} onChange={(e) => setExtra({ ...extra, start: e.target.value })} />
            {tr('下课')} <input type="time" value={extra.end} onChange={(e) => setExtra({ ...extra, end: e.target.value })} />
          </label>
          <div className="lv-cls-row">
            <span />
            <button onClick={() => setExtra(null)}>{tr('算了')}</button>
            <button className="go" disabled={busy} onClick={() => void addExtra()}>
              {tr('加上')}
            </button>
          </div>
        </div>
      ) : (
        <button className="lv-cal-more" onClick={() => (setEdit(null), setExtra({ date: today, title: '', start: '09:00', end: '10:00', location: '' }))}>
          {tr('＋ 加一节临时的课（只这一天）')}
        </button>
      )}

      <div className="lv-cls-luna">
        <b>{tr('接上家里的 Luna')}</b>
        <p>{tr('Home Assistant 订阅这个课表后，Luna 的早报会说今天有什么课，第一节课前一小时你还没起床，她会推送并叫你。')}</p>
        {feed ? (
          <>
            <p>
              <strong>{tr('地址只显示这一次')}</strong>{tr('：在 Home Assistant → 设置 → 设备与服务 → 添加集成 →')} <b>Remote Calendar</b>{tr('，日历名填「课表」，把下面的地址贴进去。别发给别人。')}
            </p>
            <pre>{feed}</pre>
            <div className="lv-cls-row">
              <span />
              <button onClick={() => void navigator.clipboard.writeText(feed).then(() => setCopied(true))}>{copied ? tr('已复制 ✓') : tr('复制')}</button>
              <button className="go" onClick={() => setFeed(null)}>
                {tr('我贴好了')}
              </button>
            </div>
          </>
        ) : (
          <div className="lv-cls-row">
            <span />
            <button className="go" disabled={busy} onClick={() => void connectLuna()}>
              {tr('做一个订阅地址')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** One meeting of a class: just this day. */
export function ClassOnce({ e, onClose, onChanged }: { e: CalEvent; onClose: () => void; onChanged: () => void }) {
  useLang()
  const c = e.cls!
  const [move, setMove] = useState<{ start: string; end: string; location: string } | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [y, m, d] = c.date.split('-').map(Number)
  const changed = c.status === 'moved' || c.status === 'canceled'

  async function run(fn: () => Promise<{ ok: boolean; j: any }>) {
    setBusy(true)
    setErr('')
    const { ok, j } = await fn()
    setBusy(false)
    if (!ok) return setErr(j.error ?? tr('没改成，再试一次'))
    onChanged()
    onClose()
  }

  const undo = () => run(() => send(`/api/school/changes/${encodeURIComponent(c.changeId!)}`, 'DELETE'))
  const cancel = () => run(() => send('/api/school/changes', 'POST', { kind: 'cancel', classId: c.classId, date: c.date }))
  const save = () => run(() => send('/api/school/changes', 'POST', { kind: 'move', classId: c.classId, date: c.date, start: move!.start, end: move!.end, location: move!.location || null }))

  return (
    <div className="lv-cls">
      <div className="lv-cal-nav">
        <button onClick={onClose} aria-label={tr('回到日程')}>
          ‹
        </button>
        <span>
          {getLang() === 'en' ? `${m}/${d}` : `${m}月${d}日`} · {e.title}
        </span>
        <i style={{ width: 28 }} />
      </div>
      {err && <p className="lv-br-err lv-tk-err">{err}</p>}
      <p className="lv-cal-day">
        {c.status === 'canceled' ? tr('这一次停课') : `${c.start}–${c.end}${c.location ? ` · ${c.location}` : ''}`}
        {c.status === 'moved' && tr('（这一次改过）')}
        {c.status === 'extra' && tr('（只这一天）')}
      </p>

      {move ? (
        <div className="lv-cls-form">
          <label>
            {tr('上课')} <input type="time" value={move.start} onChange={(x) => setMove({ ...move, start: x.target.value })} />
            {tr('下课')} <input type="time" value={move.end} onChange={(x) => setMove({ ...move, end: x.target.value })} />
          </label>
          <input value={move.location} onChange={(x) => setMove({ ...move, location: x.target.value })} placeholder={tr('教室')} maxLength={80} />
          <div className="lv-cls-row">
            <span />
            <button onClick={() => setMove(null)}>{tr('算了')}</button>
            <button className="go" disabled={busy} onClick={() => void save()}>
              {tr('只改这一次')}
            </button>
          </div>
        </div>
      ) : (
        <div className="lv-cls-row">
          {c.status === 'extra' ? (
            <button className="danger" disabled={busy} onClick={() => void undo()}>
              {tr('删掉这节加的课')}
            </button>
          ) : (
            <>
              {changed && (
                <button disabled={busy} onClick={() => void undo()}>
                  {tr('恢复原样')}
                </button>
              )}
              <span />
              {c.status !== 'canceled' && (
                <button disabled={busy} onClick={() => void cancel()}>
                  {tr('停这一次')}
                </button>
              )}
              <button className="go" disabled={busy} onClick={() => setMove({ start: c.start, end: c.end, location: c.location ?? '' })}>
                {tr('改这一次')}
              </button>
            </>
          )}
        </div>
      )}
      <p className="lv-cal-hint">
        {tr('只影响 {y} 年 {m} 月 {d} 日这一次。每周都要改的话，到「课表」里改这门课。', { y, m, d })}
      </p>
    </div>
  )
}
