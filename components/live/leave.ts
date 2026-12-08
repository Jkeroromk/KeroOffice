'use client'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, type MouseEvent } from 'react'
import { daypartOf } from './world'

// Moving between the office (/live) and the mail page (/mail): the page you leave fades out over the colour
// of the page you are going to, then the new page fades in (live.css / mail.css). Both are client-side
// navigations, and the office keeps its 3D scene while you are away (Live.tsx keepWorld).

/** the top of the office sky right now (baked.ts SKY), the colour the office opens on */
export function officeVeil() {
  return { dawn: '#9cc6ee', day: '#9cc6ee', dusk: '#5a4f92', night: '#10153a' }[daypartOf()]
}
export const MAIL_VEIL = '#f4ead8'

/** `from`: the page being left ('mail' or 'live'); returns an onClick for its links to the other page */
export function useLeave(from: 'mail' | 'live') {
  const router = useRouter()
  // arriving: drop the leaving page's fade, keep the veil until this page has faded in
  useEffect(() => {
    const root = document.documentElement
    delete root.dataset.leaving
    const id = window.setTimeout(() => root.style.removeProperty('--kero-veil'), 450)
    return () => window.clearTimeout(id)
  }, [])
  return useCallback(
    (e: MouseEvent<HTMLAnchorElement>, veil: string) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const href = e.currentTarget.getAttribute('href')
      if (!href) return
      e.preventDefault()
      const root = document.documentElement
      root.style.setProperty('--kero-veil', veil)
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return router.push(href)
      root.dataset.leaving = from
      window.setTimeout(() => router.push(href), 150)
    },
    [router, from],
  )
}
