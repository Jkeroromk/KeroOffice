'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Category, Sender, Unread, avatarSlot, initial, listMessages, listSenders, senderAction, when } from './api'
import { Bee, Glyph, MailTop, OfficeNav, ResizeHandle, Sidebar, usePaneWidth } from './Chrome'

const METHOD: Record<Sender['method'], string> = {
  one_click: '一键退订',
  mailto: '需要发邮件退订',
  none: '没有退订方式',
}

export default function Subscriptions() {
  const [senders, setSenders] = useState<Sender[] | null>(null)
  const [handled, setHandled] = useState<Sender[]>([])
  const [pages, setPages] = useState<Record<string, string>>({})
  const [showHandled, setShowHandled] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, string>>({})
  const [trashOld, setTrashOld] = useState(true)
  const [categories, setCategories] = useState<Category[]>([])
  const [accountUnread, setAccountUnread] = useState<Record<string, number> | null>(null)
  const [unread, setUnread] = useState<Unread | null>(null)
  const [museOn, setMuseOn] = useState(false)
  const side = usePaneWidth('side', 232, 196, 320)

  useEffect(() => {
    listSenders()
      .then((r) => {
        setSenders(r.senders)
        setHandled(r.handled ?? [])
      })
      .catch((e) => setError(String(e)))
    // Sidebar data (accounts, unread counts)
    listMessages({ view: 'people' })
      .then((r) => {
        setCategories(r.categories ?? [])
        setAccountUnread(r.accountUnread ?? null)
        setUnread(r.unread)
        setMuseOn(r.muse === true)
      })
      .catch(() => {})
  }, [])

  const run = async (s: Sender, action: 'unsubscribe' | 'trash_rule' | 'keep') => {
    setBusy(s.fromAddr)
    try {
      const r = await senderAction(s.fromAddr, action, trashOld)
      const note =
        action === 'keep'
          ? '已保留'
          : action === 'trash_rule'
            ? `以后自动进垃圾箱${r.trashed ? `，已移走 ${r.trashed} 封` : ''}`
            : r.ok
              ? `已退订${r.trashed ? `，已移走 ${r.trashed} 封` : ''}`
              : r.fallback === 'trash'
                ? `对方退订接口不收${r.status ? `（HTTP ${r.status}）` : ''}，已改为自动进垃圾箱${r.trashed ? `，移走 ${r.trashed} 封` : ''}`
                : r.method && r.method !== 'one_click'
                  ? '没有一键退订，可以改成自动进垃圾箱'
                  : `退订失败${r.status ? `（HTTP ${r.status}）` : ''}`
      setDone((d) => ({ ...d, [s.fromAddr]: note }))
      if (r.page) setPages((p) => ({ ...p, [s.fromAddr]: r.page as string }))
      // Dealt with: it now lives under 已处理 (also after a refresh).
      const rule = action === 'keep' ? 'keep' : action === 'trash_rule' || r.ok || r.fallback ? 'trash' : null
      if (rule) setHandled((h) => [{ ...s, rule, suggested: false }, ...h.filter((x) => x.fromAddr !== s.fromAddr)])
    } catch (e) {
      setDone((d) => ({ ...d, [s.fromAddr]: `出错了：${String(e)}` }))
    } finally {
      setBusy(null)
    }
  }

  const suggested = (senders ?? []).filter((s) => s.suggested && !done[s.fromAddr])

  const undo = async (s: Sender) => {
    setBusy(s.fromAddr)
    try {
      await senderAction(s.fromAddr, 'undo')
      setHandled((h) => h.filter((x) => x.fromAddr !== s.fromAddr))
      setDone((d) => {
        const rest = { ...d }
        delete rest[s.fromAddr]
        return rest
      })
      setSenders((list) => [{ ...s, rule: null }, ...(list ?? []).filter((x) => x.fromAddr !== s.fromAddr)])
    } finally {
      setBusy(null)
    }
  }

  const runAllSuggested = async () => {
    for (const s of suggested) await run(s, s.method === 'one_click' ? 'unsubscribe' : 'trash_rule')
  }

  return (
    <div className="hm" style={{ '--side-w': `${side.width}px` } as React.CSSProperties}>
      <MailTop mood="working" />
      <div className="hm-main">
      <Sidebar current="subs" unread={unread} museOn={museOn} categories={categories} />
      <ResizeHandle pane={side} label="拖动调整侧栏宽度" />
      <div className="hm-page hm-panel">
        <div className="hm-page-inner">
          <header style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <Link href="/mail" className="hm-icon-btn hm-phone-only" aria-label="回到邮件">
              <Glyph name="back" />
            </Link>
            <div style={{ flex: 1 }}>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>订阅与退订</h1>
              <p style={{ margin: '4px 0 0', color: 'var(--hm-dim)' }}>过去 90 天里的购物、广告和 newsletter，按发件人汇总。</p>
            </div>
          </header>

          {suggested.length > 0 && (
            <section className="hm-suggest" aria-label="建议退订">
              <Bee mood="done" size={34} />
              <div style={{ flex: 1, minWidth: 240 }}>
                <div style={{ fontWeight: 600 }}>建议退订 {suggested.length} 个发件人</div>
                <div style={{ color: 'var(--hm-body)', fontSize: 13 }}>90 天里每个都发了 3 封以上，你一封都没打开过。</div>
              </div>
              <button className="hm-btn primary" onClick={runAllSuggested} disabled={busy !== null}>
                全部退订
              </button>
            </section>
          )}

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--hm-dim)', fontSize: 13 }}>
            <input type="checkbox" checked={trashOld} onChange={(e) => setTrashOld(e.target.checked)} />
            退订时把这个发件人以前的邮件也移到垃圾箱（加了星标的不动）
          </label>

          {error && <div className="hm-empty">没加载出来：{error}</div>}
          {senders && senders.length === 0 && <div className="hm-empty">还没有订阅类邮件。同步完历史后再来看。</div>}
          {!senders && !error && <div className="hm-empty">加载中…</div>}

          {senders && senders.length > 0 && (
            <div className="hm-table">
              <div className="hm-tr head">
                <span>发件人</span>
                <span>每月</span>
                <span>最近打开</span>
                <span>退订方式</span>
                <span />
              </div>
              {senders.map((s) => (
                <div key={s.fromAddr} className={`hm-tr${s.suggested ? ' suggested' : ''}`}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <span className={`hm-avatar av-${avatarSlot(s.fromAddr)}`} style={{ width: 30, height: 30, flexBasis: 30, fontSize: 12 }} aria-hidden="true">
                      {initial(s.fromName, s.fromAddr)}
                    </span>
                    <span style={{ minWidth: 0 }}>
                      <span className="hm-ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                        {s.fromName || s.fromAddr}
                      </span>
                      <span className="hm-ellipsis" style={{ display: 'block', fontSize: 12, color: 'var(--hm-mute)' }}>
                        {s.fromAddr} · {s.account}
                      </span>
                    </span>
                  </span>
                  <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                    {s.perMonth} 封
                  </span>
                  <span style={{ fontSize: 13, color: s.lastOpened ? 'var(--hm-body)' : 'var(--hm-accent)' }}>
                    {s.lastOpened ? when(s.lastOpened) : '90 天内没打开'}
                  </span>
                  <span style={{ fontSize: 13, color: 'var(--hm-body)' }}>{METHOD[s.method]}</span>
                  <span style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>
                    {done[s.fromAddr] ? (
                      <span style={{ fontSize: 13, color: 'var(--hm-dim)', textAlign: 'right' }}>
                        {done[s.fromAddr]}
                        {pages[s.fromAddr] && (
                          <>
                            {' · '}
                            <a className="hm-link" href={pages[s.fromAddr]} target="_blank" rel="noopener noreferrer">
                              去对方页面退订
                            </a>
                          </>
                        )}
                      </span>
                    ) : (
                      <>
                        {s.method === 'one_click' ? (
                          <button className={`hm-btn${s.suggested ? ' primary' : ''}`} disabled={busy !== null} onClick={() => run(s, 'unsubscribe')}>
                            退订
                          </button>
                        ) : (
                          <button className={`hm-btn${s.suggested ? ' primary' : ''}`} disabled={busy !== null} onClick={() => run(s, 'trash_rule')}>
                            自动进垃圾箱
                          </button>
                        )}
                        <button className="hm-btn ghost" disabled={busy !== null} onClick={() => run(s, 'keep')}>
                          保留
                        </button>
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}

          {handled.length > 0 && (
            <section className="hm-handled" aria-label="已处理">
              <button className="hm-btn ghost" onClick={() => setShowHandled((v) => !v)} aria-expanded={showHandled}>
                {showHandled ? '收起' : '查看'}已处理的 {handled.length} 个发件人
              </button>
              {showHandled && (
                <div className="hm-table">
                  {handled.map((s) => (
                    <div key={s.fromAddr} className="hm-tr handled">
                      <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <span className={`hm-avatar av-${avatarSlot(s.fromAddr)}`} style={{ width: 26, height: 26, flexBasis: 26, fontSize: 11 }} aria-hidden="true">
                          {initial(s.fromName, s.fromAddr)}
                        </span>
                        <span className="hm-ellipsis" style={{ minWidth: 0 }}>
                          {s.fromName || s.fromAddr}
                          <span style={{ color: 'var(--hm-mute)', fontSize: 12 }}> · {s.fromAddr}</span>
                        </span>
                      </span>
                      <span style={{ fontSize: 13, color: 'var(--hm-dim)' }}>
                        {s.rule === 'keep' ? '保留' : '已退订 / 自动进垃圾箱'}
                      </span>
                      <span style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button className="hm-btn ghost" disabled={busy !== null} onClick={() => undo(s)}>
                          撤销
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <p style={{ margin: 0, color: 'var(--hm-mute)', fontSize: 13, maxWidth: 820 }}>
            一键退订只用发件人在邮件头里提供的标准退订地址（List-Unsubscribe），由 Kero Office 服务器发出请求，不会打开邮件正文里的任何链接。没有一键退订的发件人，可以改成以后自动进垃圾箱。
          </p>
        </div>
      </div>
      </div>
      <OfficeNav unread={Object.values(accountUnread ?? {}).reduce((a, b) => a + b, 0)} />
    </div>
  )
}
