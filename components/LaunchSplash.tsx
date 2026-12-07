'use client'
import { useEffect, useState } from 'react'
import { KeroMark } from '@/components/mail/Chrome'

// Opening animation, once each time Kero Office is opened (per browser tab /
// app launch, not on every page change). The frog pops in, the name settles,
// then the whole thing fades away.
// Respects prefers-reduced-motion.

const KEY = 'kero:launched'
const DURATION_MS = 1700

export default function LaunchSplash() {
  const [show, setShow] = useState(true)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    let seen = false
    try {
      seen = sessionStorage.getItem(KEY) === '1'
      sessionStorage.setItem(KEY, '1')
    } catch {}
    if (seen) {
      setShow(false)
      return
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const leaveAt = reduced ? 250 : DURATION_MS - 350
    const t1 = setTimeout(() => setLeaving(true), leaveAt)
    const t2 = setTimeout(() => setShow(false), leaveAt + 350)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [])

  if (!show) return null
  return (
    <div className={`kero-splash${leaving ? ' leaving' : ''}`} aria-hidden="true">
      <div className="kero-splash-mark">
        <div className="hs-frog">
          <KeroMark size={112} />
        </div>
        <div className="hs-word">Kero Office</div>
      </div>
    </div>
  )
}
