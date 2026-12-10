'use client'
import { useEffect, useMemo, useState } from 'react'
import { type Detail, type Draft, accountName, draftAction, getMessage, startReply, when } from './api'
import { Bee } from './Chrome'
import { t as tr, tx, useLang } from '@/lib/live/i18n'

// Reply box under a message: "AI 回复" writes a first draft with the mail AI,
// Jason edits it, and nothing leaves until he presses 发送 and confirms.

const OPEN = new Set(['draft', 'failed'])

export function Reply({ detail, aiOn, onDrafts }: { detail: Detail; aiOn: boolean; onDrafts: (drafts: Draft[]) => void }) {
  const drafts = useMemo(() => (detail.drafts ?? []).filter((d) => d.status !== 'discarded'), [detail.drafts])
  const current = useMemo(
    () => [...drafts].reverse().find((d) => OPEN.has(d.status) || d.status === 'sending') ?? null,
    [drafts],
  )
  const sent = drafts.filter((d) => d.status === 'sent')

  const [text, setText] = useState(current?.body ?? '')
  const [busy, setBusy] = useState<null | 'ai' | 'blank' | 'send' | 'discard'>(null)
  const [error, setError] = useState<string | null>(null)

  // A different draft (other message, or a fresh AI draft) replaces the text.
  useEffect(() => {
    setText(current?.body ?? '')
    setError(current?.status === 'failed' ? current.error ?? tr('发送失败') : null)
  }, [current?.id, current?.body, current?.status, current?.error])

  const replace = (d: Draft) => onDrafts([...(detail.drafts ?? []).filter((x) => x.id !== d.id), d])

  // Gmail / Yahoo replies go out through the NAS: watch until it reports back.
  useEffect(() => {
    if (current?.status !== 'sending') return
    let tries = 0
    const t = setInterval(async () => {
      tries++
      const fresh = await getMessage(detail.id).catch(() => null)
      const d = fresh?.drafts?.find((x) => x.id === current.id)
      if (d && d.status !== 'sending') {
        replace(d)
        clearInterval(t)
      } else if (tries > 60) clearInterval(t)
    }, 3000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.status, detail.id])

  // Keyboard shortcut r (from MailApp): start a reply if none is open.
  useEffect(() => {
    const onReply = () => {
      if (!current && busy === null && detail.folder !== 'sent') start(false)
      setTimeout(() => document.querySelector<HTMLTextAreaElement>('.hm-compose-text')?.focus(), 50)
    }
    window.addEventListener('kero:reply', onReply)
    return () => window.removeEventListener('kero:reply', onReply)
  })

  if (detail.folder === 'sent') return null
  const from = accountName(detail.account)
  const to = current?.toAddrs.join(', ') || detail.fromAddr

  const start = async (ai: boolean) => {
    setBusy(ai ? 'ai' : 'blank')
    setError(null)
    try {
      replace(await startReply(detail.id, ai))
    } catch (e) {
      setError(String((e as Error).message ?? e) === 'not-configured' ? tr('AI 还没接上') : String((e as Error).message ?? e))
    } finally {
      setBusy(null)
    }
  }

  const send = async () => {
    if (!current) return
    if (!window.confirm(tr('用 {from} 把这封回复发给 {to}？', { from, to }))) return
    setBusy('send')
    setError(null)
    try {
      replace(await draftAction(current.id, 'send', text))
    } catch (e) {
      setError(String((e as Error).message ?? e))
    } finally {
      setBusy(null)
    }
  }

  const discard = async () => {
    if (!current) return
    setBusy('discard')
    try {
      await draftAction(current.id, 'discard')
      onDrafts((detail.drafts ?? []).map((x) => (x.id === current.id ? { ...x, status: 'discarded' } : x)))
    } catch (e) {
      setError(String((e as Error).message ?? e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="hm-reply" aria-label={tr('回复')}>
      {sent.map((d) => (
        <div key={d.id} className="hm-reply-sent">
          <div className="hm-reply-sent-head">
            <span className="hm-replied-badge">{tr('✓ 你已回复')}</span>
            <span className="hm-reply-head">
              {d.sentAt ? tx(when(d.sentAt)) : ''} · {tr('发给')} {d.toAddrs.join(', ')}
            </span>
          </div>
          <div className="hm-reply-sent-body">{d.body}</div>
        </div>
      ))}

      {!current ? (
        <div className="hm-reply-bar">
          {aiOn && (
            <button className={`hm-btn${sent.length ? '' : ' primary'}`} onClick={() => start(true)} disabled={busy !== null}>
              {busy === 'ai' ? tr('蜜柚正在写…') : sent.length ? tr('让蜜柚再起草一封') : tr('让蜜柚起草回复')}
            </button>
          )}
          <button className="hm-btn" onClick={() => start(false)} disabled={busy !== null}>
            {sent.length ? tr('再写一封') : tr('写回复')}
          </button>
          {error && <span className="hm-reply-error">{error}</span>}
        </div>
      ) : (
        <div className={`hm-compose${current.author === 'muse' ? ' muse' : ''}`}>
          {current.author === 'muse' && (
            <div className="hm-compose-who">
              <Bee mood="done" size={26} />
              <b>{tr('蜜柚起草的回复')}</b>
              {current.status !== 'sending' && <span className="hm-tag hot">{tr('没发 · 等你点头')}</span>}
            </div>
          )}
          <div className="hm-reply-head">
            {tr('回复 {to} · 从 {from}', { to, from })}
          </div>
          <textarea
            className="hm-compose-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={current.status === 'sending' || busy !== null}
            placeholder={tr('写点什么…')}
            rows={Math.min(18, Math.max(6, text.split('\n').length + 1))}
            aria-label={tr('回复内容')}
          />
          <div className="hm-compose-actions">
            {current.status === 'sending' ? (
              <span className="hm-reply-note">{tr('正在发送…（Gmail / Yahoo 经 NAS 发出，NAS 休息时会在它醒来后发出）')}</span>
            ) : (
              <>
                {error && <span className="hm-reply-error">{error}</span>}
                <span style={{ flex: 1 }} />
                {aiOn && (
                  <button className="hm-btn ghost" onClick={() => start(true)} disabled={busy !== null}>
                    {busy === 'ai' ? tr('蜜柚正在写…') : tr('让蜜柚重写')}
                  </button>
                )}
                <button className="hm-btn ghost" onClick={discard} disabled={busy !== null}>
                  {tr('放弃')}
                </button>
                <button className="hm-btn primary" onClick={send} disabled={busy !== null || !text.trim()}>
                  {busy === 'send' ? tr('发送中…') : current.author === 'muse' ? tr('看过了，发送') : tr('发送')}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
