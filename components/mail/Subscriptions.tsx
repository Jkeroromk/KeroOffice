'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Category, type FoundSender, Sender, Unread, avatarSlot, initial, listMessages, listSenders, searchSenders, senderAction, when } from './api'
import { blockTarget, isDomainRule } from '@/lib/mail/block'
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

  // ── 拉黑: search any sender (or type an address / @domain) and block it; its mail goes straight to the trash ──
  const [q, setQ] = useState('')
  const [found, setFound] = useState<FoundSender[] | null>(null)
  const [blockNote, setBlockNote] = useState<string | null>(null)
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) return setFound(null)
    let alive = true
    const t = setTimeout(() => {
      searchSenders(term)
        .then((r) => alive && setFound(r))
        .catch(() => alive && setFound([]))
    }, 250)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q])
  const typed = blockTarget(q)
  const isBlockedHere = (addr: string) => handled.some((h) => h.rule === 'trash' && (h.fromAddr === addr || h.fromAddr === addr.slice(addr.lastIndexOf('@'))))
  const block = async (target: string, name: string | null = null) => {
    setBusy(target)
    setBlockNote(null)
    try {
      const r = await senderAction(target, 'trash_rule', trashOld)
      if (!r.ok) throw new Error('没拉黑成功')
      const who = isDomainRule(target) ? `整个 ${target}` : target
      setBlockNote(`已拉黑 ${who}${r.trashed ? `，以前的 ${r.trashed} 封也移进了垃圾箱` : ''}。以后的信会直接进垃圾箱。`)
      setHandled((h) => [
        { fromAddr: target, fromName: name, account: '', count90d: 0, opened90d: 0, perMonth: 0, lastReceived: new Date().toISOString(), lastOpened: null, method: 'none', rule: 'trash', suggested: false },
        ...h.filter((x) => x.fromAddr !== target),
      ])
      setSenders((list) => (list ?? []).filter((x) => x.fromAddr !== target && !(isDomainRule(target) && x.fromAddr.endsWith(target))))
      setFound((f) => f?.map((x) => (x.fromAddr === target || (isDomainRule(target) && x.fromAddr.endsWith(target)) ? { ...x, rule: 'trash' } : x)) ?? null)
    } catch (e) {
      setBlockNote(String((e as Error).message ?? e))
    } finally {
      setBusy(null)
    }
  }
  const unblock = async (target: string) => {
    setBusy(target)
    try {
      await senderAction(target, 'undo')
      setHandled((h) => h.filter((x) => x.fromAddr !== target))
      setFound((f) => f?.map((x) => (x.fromAddr === target || (isDomainRule(target) && x.fromAddr.endsWith(target)) ? { ...x, rule: null } : x)) ?? null)
      setBlockNote(`已取消拉黑 ${target}`)
    } finally {
      setBusy(null)
    }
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

          <section className="hm-block" aria-label="拉黑发件人">
            <div className="hm-block-head">
              <b>拉黑发件人</b>
              <span className="hm-sub">搜名字或邮箱，拉黑后它的信会直接进垃圾箱，不再出现在列表和推送里。</span>
            </div>
            <label className="hm-search hm-block-search">
              <Glyph name="search" size={14} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜发件人名字、邮箱，或输入 @域名 拉黑整个域名" aria-label="搜索要拉黑的发件人" />
            </label>
            {blockNote && (
              <p className="hm-sub" role="status" style={{ margin: 0 }}>
                {blockNote}
              </p>
            )}
            {typed && !found?.some((f) => f.fromAddr === typed) && (
              <div className="hm-block-row">
                <span className="hm-manage-ic">{isDomainRule(typed) ? '🌐' : '✉️'}</span>
                <span className="hm-manage-text">
                  <b>{isDomainRule(typed) ? `整个 ${typed}` : typed}</b>
                  <small>{isDomainRule(typed) ? `所有 ${typed} 发来的信` : '按你输入的地址拉黑'}</small>
                </span>
                {isBlockedHere(typed) ? (
                  <button className="hm-btn ghost" disabled={busy !== null} onClick={() => unblock(typed)}>
                    已拉黑 · 撤销
                  </button>
                ) : (
                  <button className="hm-btn danger-fill" disabled={busy !== null} onClick={() => block(typed)}>
                    拉黑
                  </button>
                )}
              </div>
            )}
            {found && found.length === 0 && !typed && <p className="hm-sub" style={{ margin: 0 }}>没找到这个发件人。可以直接输入完整邮箱或 @域名 来拉黑。</p>}
            {found?.map((f) => {
              const domain = f.fromAddr.slice(f.fromAddr.lastIndexOf('@'))
              const blockedBy = handled.find((h) => h.rule === 'trash' && (h.fromAddr === f.fromAddr || h.fromAddr === domain))?.fromAddr
              return (
                <div key={f.fromAddr} className="hm-block-row">
                  <span className={`hm-avatar av-${avatarSlot(f.fromAddr)}`} style={{ width: 30, height: 30, flexBasis: 30, fontSize: 12 }} aria-hidden="true">
                    {initial(f.fromName, f.fromAddr)}
                  </span>
                  <span className="hm-manage-text">
                    <b>{f.fromName || f.fromAddr}</b>
                    <small>
                      {f.fromAddr} · {f.account} · 最近 {when(f.lastReceived)}
                    </small>
                  </span>
                  {blockedBy || f.rule === 'trash' ? (
                    <button className="hm-btn ghost" disabled={busy !== null || !blockedBy} onClick={() => blockedBy && unblock(blockedBy)}>
                      已拉黑{blockedBy && blockedBy !== f.fromAddr ? `（${blockedBy}）` : ''} · 撤销
                    </button>
                  ) : (
                    <span style={{ display: 'flex', gap: 6 }}>
                      <button className="hm-btn ghost hm-desk-only" disabled={busy !== null} onClick={() => block(domain, f.fromName)} title={`拉黑所有 ${domain} 发来的信`}>
                        整个 {domain}
                      </button>
                      <button className="hm-btn danger-fill" disabled={busy !== null} onClick={() => block(f.fromAddr, f.fromName)}>
                        拉黑
                      </button>
                    </span>
                  )}
                </div>
              )
            })}
          </section>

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
            退订或拉黑时，把这个发件人以前的邮件也移到垃圾箱（加了星标的不动）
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
                        {s.rule === 'keep' ? '保留' : s.count90d === 0 && !s.fromName ? '已拉黑' : '已退订 / 自动进垃圾箱'}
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
