'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'

// /engine — "连接我的引擎": each user makes a key for their own Kero Engine (engine/ on their PC or NAS), sees
// whether it is on, and revokes keys. The token is shown once, right after it is made (lib/live/engine-key.ts).

type Key = { id: string; name: string | null; hint: string; scope?: 'engine' | 'events' | 'home'; createdAt: string; lastUsedAt: string | null }

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false }) : '还没用过')

export default function EngineKeys() {
  const [keys, setKeys] = useState<Key[] | null>(null)
  const [online, setOnline] = useState(false)
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState<{ token: string; key: Key } | null>(null)
  const [copied, setCopied] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const origin = typeof window === 'undefined' ? '' : window.location.origin

  const load = useCallback(async () => {
    const r = await fetch('/api/engine-keys', { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return setErr(j.error ?? `出错了（${r.status}）`)
    setKeys(j.keys)
    setOnline(!!j.online)
  }, [])

  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 15_000)
    return () => clearInterval(t)
  }, [load])

  async function make(scope: 'engine' | 'events' = 'engine') {
    setBusy(true)
    setErr('')
    setCopied(false)
    try {
      const r = await fetch('/api/engine-keys', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: name || (scope === 'events' ? 'claude.ai 项目' : ''), scope }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) return setErr(j.error ?? `出错了（${r.status}）`)
      setFresh(j)
      setName('')
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function revoke(k: Key) {
    if (!confirm(`撤掉钥匙 …${k.hint}${k.name ? `（${k.name}）` : ''}？用它的引擎会马上断开。`)) return
    const r = await fetch(`/api/engine-keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' })
    if (!r.ok) setErr('没撤掉，刷新再试一次')
    if (fresh?.key.id === k.id) setFresh(null)
    await load()
  }

  const eventsKey = fresh?.key.scope === 'events'
  // an events key goes into the claude.ai cloud environment's variables, not into an engine.json
  const config = !fresh ? '' : eventsKey ? `KERO_URL=${origin}\nKERO_EVENTS_TOKEN=${fresh.token}` : JSON.stringify({ url: origin, token: fresh.token, brain: '~/KeroBrain' }, null, 2)

  async function copy() {
    await navigator.clipboard.writeText(config)
    setCopied(true)
  }

  return (
    <main className="rv">
      <div className="en">
        <header className="rv-top">
          <Link href="/live" className="rv-btn" title="回到 Kero Office">← 办公室</Link>
          <h1>连接我的引擎</h1>
          <span className="rv-grow" />
          <span className="rv-badge">
            <i className={`en-dot${online ? ' on' : ''}`} />
            {online ? '引擎在线' : '引擎没开'}
          </span>
        </header>

        <p className="rv-note">
          引擎是你自己电脑（或 NAS）上的 Claude Code，小动物们用它替你干活。它只拿你自己的任务；你的笔记（KeroBrain）只留在那台机器上，不会上传。
        </p>

        {err && <p className="rv-note err">{err}</p>}

        {fresh && (
          <section className="rv-note en-new">
            {eventsKey ? (
              <>
                <strong>项目同步钥匙做好了。它只显示这一次</strong>：把下面两行加进 Claude 云端环境的环境变量。这把钥匙只能让小动物报动态，不能领任务。不要提交进代码仓库。
              </>
            ) : (
              <>
                <strong>新钥匙做好了。它只显示这一次</strong>：现在就把下面这段存成那台机器上的 <code>~/.kero/engine.json</code>，不要发给别人，也不要提交进代码仓库。
              </>
            )}
            <pre>{config}</pre>
            <div className="en-row">
              <button className="rv-btn" onClick={() => void copy()}>{copied ? '已复制 ✓' : '复制'}</button>
              <button className="rv-btn" onClick={() => setFresh(null)}>我存好了</button>
            </div>
          </section>
        )}

        <h2>怎么连</h2>
        <ol>
          <li>那台机器上装好 Node 18+ 和 Claude Code，并用 <code>claude</code> 登录一次。</li>
          <li>拿到 KeroOffice 的 <code>engine/</code> 文件夹。</li>
          <li>在下面做一把新钥匙，把显示的内容存成 <code>~/.kero/engine.json</code>（Linux / NAS 上再 <code>chmod 600</code>）。</li>
          <li>
            运行 <code>node engine/kero-engine.mjs --once</code> 试一次，没报错就去掉 <code>--once</code> 让它常驻。右上角变成「引擎在线」就连上了。
          </li>
        </ol>

        <h2>我的钥匙</h2>
        {keys === null ? (
          <p className="rv-mute">加载中…</p>
        ) : (
          <ul className="en-keys">
            {keys.length === 0 && <li className="rv-mute">还没有钥匙</li>}
            {keys.map((k) => (
              <li key={k.id}>
                <div>
                  <strong>…{k.hint}</strong> {k.scope === 'events' && <span className="rv-mute">· 只报动态</span>}{k.scope === 'home' && <span className="rv-mute">· 只读课表（家里的 Luna）</span>} {k.name && <span>· {k.name}</span>}
                  <div className="rv-mute">
                    做于 {when(k.createdAt)} · 最近使用 {when(k.lastUsedAt)}
                  </div>
                </div>
                <button className="rv-btn danger" onClick={() => void revoke(k)}>撤掉</button>
              </li>
            ))}
          </ul>
        )}
        <div className="en-row">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="给它起个名字，比如「家里的 NAS」" maxLength={40} />
          <button className="rv-btn" disabled={busy} onClick={() => void make()}>＋ 做一把新钥匙</button>
        </div>

        <h2>同步 claude.ai 项目</h2>
        <p className="rv-note">
          想让 claude.ai 项目（比如美术工坊、技术组）里的线程在办公室里看得见：做一把只能报动态的钥匙，放进 Claude 云端环境的变量里，再在每个项目的说明里加上上报的那段话。线程开工，对应的小动物就坐下；做完就起身；等你的时候房间会亮起「等你」。
        </p>
        <div className="en-row">
          <button className="rv-btn" disabled={busy} onClick={() => void make('events')}>＋ 做一把项目同步钥匙</button>
        </div>
      </div>
    </main>
  )
}
