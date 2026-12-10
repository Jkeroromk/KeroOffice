'use client'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, type MouseEvent } from 'react'
import { daypartOf } from './world'
import { TEAMS, type Animal } from '@/lib/live/teams'
import { initLang, t } from '@/lib/live/i18n'

// Moving between the office (/live) and the mail page (/mail): a little game-style swap screen (Jason 12-09). One
// animal's 2D face (a different one each time) pops up over the colour of the page you are going to, with a short
// loading bar; then the new page opens under it and the face shrinks away.
// Both are client-side navigations, and the office keeps its 3D scene while you are away (Live.tsx keepWorld).
// The swap screen is plain DOM on <body>, so it stays up while React swaps the page. Reduced motion: no swap.

const EMOTES = 6 // frames in an emote sheet (TeamRail FRAMES)
const EMOTE_DONE = 2 // the happy one
const SWAP_MS = 620 // the swap screen's pop and loading bar, before the page changes
const LAST = 'kero.swap.last'

/** A different animal each swap (not the one from last time). */
function nextAnimal(): { animal: Animal; char: string } {
  let last = ''
  try {
    last = sessionStorage.getItem(LAST) ?? ''
  } catch {}
  const pool = TEAMS.filter((x) => x.animal !== last)
  const pick = pool[Math.floor(Math.random() * pool.length)]
  try {
    sessionStorage.setItem(LAST, pick.animal)
  } catch {}
  return { animal: pick.animal, char: t(pick.char) }
}

/** Puts the swap screen up; resolves when it has had its moment, so the page can change under it. */
function showSwap(veil: string, to: 'mail' | 'live'): Promise<void> {
  document.getElementById('kero-swap')?.remove()
  const { animal, char } = nextAnimal()
  const el = document.createElement('div')
  el.id = 'kero-swap'
  el.className = 'kero-swap'
  el.setAttribute('aria-hidden', 'true')
  el.style.setProperty('--veil', veil)
  el.dataset.to = to
  el.innerHTML = `<div class="ks-face"></div><div class="ks-word">Kero Office</div><div class="ks-bar"><i></i></div><p class="ks-tip"></p>`
  // its 2D emote sheet (public/live/sprites/<animal>-emotes.webp, the same faces as the 团队 list): the "done" smile
  const face = el.querySelector<HTMLElement>('.ks-face')!
  face.style.backgroundImage = `url(/live/sprites/${animal}-emotes.webp)`
  face.style.backgroundPosition = `${(EMOTE_DONE / (EMOTES - 1)) * 100}% 0`
  el.querySelector('.ks-tip')!.textContent = to === 'mail' ? t('{who}带你去收件台…', { who: char }) : t('{who}带你回办公室…', { who: char })
  document.body.appendChild(el)
  // never left up if the page does not change after all
  window.setTimeout(() => el.isConnected && !el.classList.contains('out') && endSwap(), 6000)
  return new Promise((done) => window.setTimeout(done, SWAP_MS))
}

/** The new page is up: the frog shrinks away and the swap screen fades. */
function endSwap() {
  const el = document.getElementById('kero-swap')
  if (!el || el.classList.contains('out')) return
  // let the new page paint once under it first
  window.setTimeout(() => {
    el.classList.add('out')
    window.setTimeout(() => el.remove(), 480)
  }, 120)
}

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
    initLang()
    endSwap()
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
      router.prefetch(href)
      void showSwap(veil, from === 'live' ? 'mail' : 'live').then(() => router.push(href))
    },
    [router, from],
  )
}
