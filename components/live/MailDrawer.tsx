'use client'

// One email, handled without leaving the office: the same body view and reply box as /mail, in a drawer.
// Opened from the 收件台 panel (items whose href is /mail?m=<id>).
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import '@/app/mail/mail.css'
import { Attachments, HtmlFrame, PreviewModal, TextBody, type Preview } from '@/components/mail/MailBody'
import { Reply } from '@/components/mail/Reply'
import { accountName, askMuse, getMessage, patchMessage, requestBody, when, type Detail } from '@/components/mail/api'
import { t, tx, useLang } from '@/lib/live/i18n'

export function MailDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  useLang()
  const [detail, setDetail] = useState<Detail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [bodyState, setBodyState] = useState<'ok' | 'waiting' | 'unavailable'>('ok')

  const load = useCallback(async () => {
    try {
      const d = await getMessage(id)
      setDetail(d)
      setError(null)
      return d
    } catch (e) {
      setError(e instanceof Error ? e.message : t('打不开这封邮件'))
      return null
    }
  }, [id])

  useEffect(() => {
    let alive = true
    let timer: number | undefined
    setDetail(null)
    setBodyState('ok')
    ;(async () => {
      const d = await load()
      if (!alive || !d) return
      if (!d.readAt) patchMessage(id, { read: true }).catch(() => {})
      if (d.hasBody && d.bodyHtml) return
      // the body is fetched on demand by mail-sync on the NAS: ask, then look again a few times
      const r = await requestBody(id).catch(() => ({ status: 'unavailable' as const }))
      if (!alive) return
      if (r.status === 'unavailable') return setBodyState(d.hasBody ? 'ok' : 'unavailable')
      if (r.status === 'ready') return void load()
      setBodyState(d.hasBody ? 'ok' : 'waiting')
      let tries = 0
      timer = window.setInterval(async () => {
        const n = await load()
        if (!alive) return
        if ((n && n.hasBody && (n.bodyHtml || r.status === 'queued')) || ++tries > 10) {
          window.clearInterval(timer)
          setBodyState(n?.hasBody ? 'ok' : 'unavailable')
        }
      }, 2500)
    })()
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [id, load])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !preview && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, preview])

  async function act(name: string, patch: Parameters<typeof patchMessage>[1], close: boolean) {
    setBusy(name)
    try {
      await patchMessage(id, patch)
      onChanged()
      if (close) onClose()
      else await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : t('没改成，再试一次'))
    } finally {
      setBusy(null)
    }
  }
  async function summarise() {
    setBusy('muse')
    try {
      await askMuse(id)
      await load()
    } catch {
      setError(t('AI 这次没读成，等一下再试'))
    } finally {
      setBusy(null)
    }
  }

  const needs = !!detail?.labels.includes('需要处理')
  return (
    <div className="lv-mail-wrap" role="dialog" aria-label={t('邮件')}>
      <button className="lv-mail-scrim" aria-label={t('关闭')} onClick={onClose} />
      <aside className="hm lv-mail">
        <header className="lv-mail-head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2>{detail?.subject || (detail ? t('(无标题)') : t('正在打开…'))}</h2>
            {detail && (
              <p className="hm-sub">
                {detail.fromName || detail.fromAddr} · {tx(when(detail.receivedAt))} · {accountName(detail.account)}
              </p>
            )}
          </div>
          <button className="hm-btn ghost" onClick={onClose} aria-label={t('关闭')}>
            ✕
          </button>
        </header>

        {detail && (
          <div className="lv-mail-acts">
            {needs ? (
              <button className="hm-btn primary" disabled={!!busy} onClick={() => act('done', { done: true }, true)}>
                {busy === 'done' ? '…' : t('标记已处理')}
              </button>
            ) : (
              <button className="hm-btn" disabled={!!busy} onClick={() => act('done', { done: false }, false)}>
                {t('放回需要处理')}
              </button>
            )}
            <button className="hm-btn" disabled={!!busy} onClick={() => act('archive', { archive: true }, true)}>
              {busy === 'archive' ? '…' : t('归档')}
            </button>
            <button className="hm-btn danger" disabled={!!busy} onClick={() => act('trash', { trash: true }, true)}>
              {t('删除')}
            </button>
            <span style={{ flex: 1 }} />
            <Link className="hm-btn ghost" href={`/mail?m=${id}`}>
              {t('在邮箱里打开')}
            </Link>
          </div>
        )}

        <div className="lv-mail-body">
          {error && <div className="hm-empty">{error}</div>}
          {detail && (
            <>
              {detail.summary ? (
                <section className="hm-muse">
                  <span style={{ flex: 1 }}>{detail.summary}</span>
                </section>
              ) : (
                <section className="hm-muse">
                  <span style={{ flex: 1 }}>{t('这封还没有摘要。')}</span>
                  <button className="hm-btn" onClick={summarise} disabled={busy === 'muse'}>
                    {busy === 'muse' ? t('正在读…') : t('让 AI 读一下')}
                  </button>
                </section>
              )}
              {detail.hasBody ? (
                detail.bodyHtml ? (
                  <HtmlFrame html={detail.bodyHtml} images />
                ) : (
                  <TextBody text={detail.bodyText ?? ''} />
                )
              ) : bodyState === 'unavailable' ? (
                <div className="hm-empty">{t('正文暂时取不到：NAS 上的同步服务可能在休息。')}</div>
              ) : (
                <div className="hm-empty">{t('正在从 {account} 取正文…', { account: accountName(detail.account) })}</div>
              )}
              {detail.attachments && detail.attachments.length > 0 && <Attachments id={detail.id} items={detail.attachments} onPreview={setPreview} />}
              <Reply
                detail={detail}
                aiOn
                onDrafts={(drafts) => {
                  setDetail((cur) => (cur ? { ...cur, drafts } : cur))
                  if (drafts.some((d) => d.status === 'sent')) onChanged()
                }}
              />
            </>
          )}
        </div>
        {preview && <PreviewModal preview={preview} onClose={() => setPreview(null)} />}
      </aside>
    </div>
  )
}
