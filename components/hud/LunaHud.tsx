'use client'

import { useEffect, useRef, useState } from 'react'
import type { HudSnapshot, LunaStatus } from '@/lib/home/luna'

// The Luna HUD (/hud): a portrait screen that stays on all day. Three parts, top to bottom: Luna in her halo with
// what she is doing now; the conversation (Home Assistant posts each line to /api/home/luna); cards for the
// weather, the next class, the house and the ElevenLabs quota. Drawn on a 540×960 stage scaled to the screen.
//
// Always-on care: the whole picture drifts a few pixels every few minutes (no fixed pixels for burn-in), and late
// at night, when Luna has been quiet for a while, it dims.

const POLL_MS = 2500
const DRIFT_MS = 3 * 60_000
const QUIET_DIM_MS = 10 * 60_000
const STATUS_TEXT: Record<LunaStatus, string> = { idle: '待命', listening: '在听', thinking: '在想', speaking: '正在回答' }
const WEEK = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

export default function LunaHud() {
  const [snap, setSnap] = useState<HudSnapshot | null>(null)
  const [signedOut, setSignedOut] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const [scale, setScale] = useState(1)
  const [drift, setDrift] = useState({ x: 0, y: 0 })
  const busy = useRef(false)

  useEffect(() => {
    let alive = true
    const load = async () => {
      if (busy.current || document.hidden) return
      busy.current = true
      try {
        const r = await fetch('/api/home/hud', { cache: 'no-store' })
        if (r.status === 401) return void (alive && setSignedOut(true))
        if (r.ok && alive) setSnap(await r.json())
      } catch {
        /* offline: keep the last picture */
      } finally {
        busy.current = false
      }
    }
    void load()
    const t = setInterval(load, POLL_MS)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    const d = setInterval(() => setDrift({ x: Math.round(Math.random() * 12 - 6), y: Math.round(Math.random() * 12 - 6) }), DRIFT_MS)
    const fit = () => setScale(Math.min(window.innerWidth / 540, window.innerHeight / 960))
    fit()
    window.addEventListener('resize', fit)
    return () => {
      clearInterval(t)
      clearInterval(d)
      window.removeEventListener('resize', fit)
    }
  }, [])

  // keep the screen awake where the browser allows it
  useEffect(() => {
    let lock: any = null
    const ask = async () => {
      try {
        lock = await (navigator as any).wakeLock?.request('screen')
      } catch {
        /* not allowed here */
      }
    }
    void ask()
    const again = () => document.visibilityState === 'visible' && void ask()
    document.addEventListener('visibilitychange', again)
    return () => {
      document.removeEventListener('visibilitychange', again)
      lock?.release?.().catch?.(() => {})
    }
  }, [])

  const status: LunaStatus = snap?.status ?? 'idle'
  const lines = snap?.lines ?? []
  const last = lines[lines.length - 1]
  const lastAt = last ? Date.parse(last.at) : 0
  const hour = now.getHours()
  const dim = status === 'idle' && (hour >= 1 && hour < 7) && now.getTime() - lastAt > QUIET_DIM_MS
  const hm = `${String(hour).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const date = `${WEEK[now.getDay()]} · ${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`

  return (
    <div className="hud-root">
      <div className={`hud s-${status}${dim ? ' dim' : ''}`} style={{ transform: `scale(${scale})` }}>
        <div className="drift" style={{ transform: `translate(${drift.x}px, ${drift.y}px)` }}>
          <div className="light" />
          <div className="safe">
            <div className="corner">
              <span>
                <b>{hm}</b>
                {date}
              </span>
              <span>KERO OFFICE · HOME</span>
            </div>

            <div className="core">
              <div className="halo">
                <i className="d" />
                <i className="b" />
                <i className="a" />
                <i className="tick" />
                <i className="c" />
              </div>
              <img className="luna" src="/hud/luna.webp" alt="Luna" draggable={false} />
              <div className="id">
                <h1>LUNA</h1>
                <div className="st">
                  <span className="dot" />
                  {STATUS_TEXT[status]}
                  <span className="wave">
                    <em /><em /><em /><em /><em /><em />
                  </span>
                </div>
              </div>
            </div>

            {signedOut ? (
              <p className="signin">
                先 <a href="/login">登录 Kero Office</a>，Luna 的画面才会出来
              </p>
            ) : (
              <Talk lines={lines} speaking={status === 'speaking'} />
            )}
            <div className="rule" />
            <Cards snap={snap} />
          </div>
        </div>
      </div>
    </div>
  )
}

function Talk({ lines, speaking }: { lines: HudSnapshot['lines']; speaking: boolean }) {
  if (!lines.length) {
    return (
      <div className="talk">
        <p className="hello">叫一声 Luna，这里会显示你们说的话</p>
      </div>
    )
  }
  const lastLuna = [...lines].reverse().find((l) => l.who === 'luna')
  const shown = lines.slice(-8)
  return (
    <div className="talk">
      {shown.map((l, i) => {
        const live = l === lastLuna && i >= shown.length - 2
        return (
          <div key={l.id} className={`ln by-${l.who}${live ? ' live' : ''}`}>
            <span className="who">{l.who === 'luna' ? 'LUNA' : 'JASON'}</span>
            <span className="txt">
              <span>
                {l.text}
                {live && speaking && <span className="caret" />}
              </span>
            </span>
          </div>
        )
      })}
    </div>
  )
}

function Cards({ snap }: { snap: HudSnapshot | null }) {
  const w = snap?.weather
  const k = snap?.nextClass
  const h = snap?.home
  const v = snap?.voice
  const pct = v ? Math.max(0, Math.min(100, Math.round(((v.limit - v.used) / v.limit) * 100))) : 0
  const left = v ? Math.max(0, v.limit - v.used) : 0
  const reset = v?.resetAt ? new Date(v.resetAt) : null
  return (
    <div className="cards">
      <div className="c">
        <h4>
          天气 Weather<span>{w?.place ?? ''}</span>
        </h4>
        {w ? (
          <>
            <div className="big">
              {w.temp}°<small>{w.text}</small>
            </div>
            <div className="sub">{w.low !== null && w.high !== null ? `今天 ${w.low}° ~ ${w.high}°` : ' '}</div>
          </>
        ) : (
          <div className="sub muted">等 Home Assistant 发来</div>
        )}
      </div>
      <div className="c">
        <h4>
          {k?.day === 'tomorrow' ? '明天的课' : '今天的课'}
          <span>{k ? `共 ${k.count} 节` : ''}</span>
        </h4>
        {k ? (
          <>
            <div className="big">
              {k.start}
              <small>{k.title}</small>
            </div>
            <div className="sub">{['第一节', k.location].filter(Boolean).join(' · ')}</div>
          </>
        ) : (
          <div className="sub muted">今明两天没有课</div>
        )}
      </div>
      <div className="c wide home">
        <h4>
          家里 Home<span>Home Assistant</span>
        </h4>
        <Fact warn={false} ok={!!h && !h.lights.length} big={h ? (h.lights.length ? `${h.lights.length} 盏` : '全关') : '—'} small={h?.lights.length ? h.lights.join(' ') : '灯'} />
        <Fact warn={!!h?.openings.length} ok={!!h && !h.openings.length} big={h ? (h.openings.length ? `${h.openings.length} 处开着` : '全关') : '—'} small={h?.openings.length ? h.openings.join(' ') : '门窗'} />
        <Fact warn={!!h?.leaks.length} ok={!!h && !h.leaks.length} big={h ? (h.leaks.length ? '漏水！' : '正常') : '—'} small={h?.leaks.length ? h.leaks.join(' ') : '漏水'} />
        <Fact
          warn={!!h?.lowBattery.length}
          ok={!!h && !h.lowBattery.length}
          big={h ? (h.lowBattery.length ? `${h.lowBattery[0].name} ${h.lowBattery[0].pct}%` : '都够') : '—'}
          small={h && h.lowBattery.length > 1 ? `低电量 · 还有 ${h.lowBattery.length - 1} 个` : '低电量'}
        />
      </div>
      <div className="c wide">
        <h4>
          ElevenLabs<span>{reset ? `${reset.getMonth() + 1}.${reset.getDate()} 重置` : ''}</span>
        </h4>
        {v ? (
          <>
            <div className="big" style={{ fontSize: 15 }}>
              {pct}%<small>剩 {left >= 1000 ? `${(left / 1000).toFixed(1)}k` : left} 字</small>
            </div>
            <div className="bar">
              <i style={{ width: `${pct}%` }} />
            </div>
          </>
        ) : (
          <div className="sub muted">等 Home Assistant 发来</div>
        )}
      </div>
    </div>
  )
}

function Fact({ big, small, warn, ok }: { big: string; small: string; warn: boolean; ok: boolean }) {
  return (
    <div className={`hs${warn ? ' warn' : ok ? ' ok' : ''}`}>
      <b>{big}</b>
      <span>{small}</span>
    </div>
  )
}
