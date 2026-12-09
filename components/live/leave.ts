'use client'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, type MouseEvent } from 'react'
import { daypartOf } from './world'
import { TEAMS, type Animal } from '@/lib/live/teams'
import { initLang, t } from '@/lib/live/i18n'

// Moving between the office (/live) and the mail page (/mail): a little game-style swap screen (Jason 12-09). The
// Kero Office frog pops up over the colour of the page you are going to, with one of the animals waving (a
// different one each time) and a short loading bar; then the new page opens under it and the frog shrinks away.
// Both are client-side navigations, and the office keeps its 3D scene while you are away (Live.tsx keepWorld).
// The swap screen is plain DOM on <body>, so it stays up while React swaps the page. Reduced motion: no swap.

const FROG = `<svg viewBox="0 0 28 28" aria-hidden="true"><ellipse cx="14" cy="17.5" rx="12" ry="8.8" fill="#7cc96a"/><circle cx="8.4" cy="9.4" r="4.9" fill="#7cc96a"/><circle cx="19.6" cy="9.4" r="4.9" fill="#7cc96a"/><circle cx="8.4" cy="9" r="2.7" fill="#fff"/><circle cx="19.6" cy="9" r="2.7" fill="#fff"/><circle cx="8.9" cy="9.3" r="1.5" fill="#2b2320"/><circle cx="19.1" cy="9.3" r="1.5" fill="#2b2320"/><ellipse cx="6.6" cy="17.2" rx="1.8" ry="1.1" fill="#ff9db0"/><ellipse cx="21.4" cy="17.2" rx="1.8" ry="1.1" fill="#ff9db0"/><path d="M10.6 18.4q3.4 2.8 6.8 0" stroke="#3f7a35" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>`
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

type Sheet = { w: number; h: number; frames: Record<string, { x: number; y: number; w: number; h: number }> }
const sheets = new Map<string, Promise<Sheet | null>>()
const sheetOf = (animal: string) => {
  if (!sheets.has(animal)) sheets.set(animal, fetch(`/live/sprites/${animal}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null))
  return sheets.get(animal)!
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
  el.innerHTML = `<div class="ks-stage"><div class="ks-frog">${FROG}</div><div class="ks-animal"></div></div><div class="ks-word">Kero Office</div><div class="ks-bar"><i></i></div><p class="ks-tip"></p>`
  el.querySelector('.ks-tip')!.textContent = to === 'mail' ? t('{who}带你去收件台…', { who: char }) : t('{who}带你回办公室…', { who: char })
  document.body.appendChild(el)
  // never left up if the page does not change after all
  window.setTimeout(() => el.isConnected && !el.classList.contains('out') && endSwap(), 6000)
  // the animal waving (its sprite sheet's "wave" frame), once its sheet is known
  void sheetOf(animal).then((sheet) => {
    const f = sheet?.frames.wave ?? sheet?.frames.stand
    const a = el.querySelector<HTMLElement>('.ks-animal')
    if (!sheet || !f || !a) return
    a.style.aspectRatio = `${f.w} / ${f.h}`
    a.style.backgroundImage = `url(/live/sprites/${animal}.webp)`
    a.style.backgroundSize = `${(sheet.w / f.w) * 100}% ${(sheet.h / f.h) * 100}%`
    a.style.backgroundPosition = `${sheet.w === f.w ? 0 : (f.x / (sheet.w - f.w)) * 100}% ${sheet.h === f.h ? 0 : (f.y / (sheet.h - f.h)) * 100}%`
    a.classList.add('in')
  })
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
