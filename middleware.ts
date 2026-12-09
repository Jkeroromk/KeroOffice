import { NextResponse, type NextRequest } from 'next/server'
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'

const isPublicRoute = createRouteMatcher([
  // The official site (landing + downloads) for anyone, in Chinese and English, and its art
  '/',
  '/en',
  '/site/(.*)',
  '/downloads/(.*)',
  '/login(.*)',
  // Login page art (static, no data)
  '/live/lineup.webp',
  '/sso-callback(.*)',
  // Machine-to-machine; every request is checked with an HMAC signature in the route
  '/api/mail/ingest',
  '/api/mail/commands',
  '/api/mail/muse',
  '/api/mail/attachments',
  // the KeroDeck Stream Deck plugin on Jason's PC: HMAC with KERO_DECK_SECRET, checked in the route
  '/api/live/deck',
  // Kero Engine (the animals on Jason's own Claude, engine/): its own engine key (Bearer), checked in the route
  '/api/live/engine',
  // the hourly revenue sync (workers/mail-relay cron): HMAC with REVENUE_CRON_SECRET, checked in the route
  '/api/revenue/cron',
  // the class-schedule calendar feed for the owner's Home Assistant (豆豆 / Luna): a home key, checked in the route
  '/api/home/classes.ics',
  // 豆豆 / Luna asks how the Claude threads are doing: the same home key, checked in the route
  '/api/home/progress',
  // 豆豆 / Luna asks 墨白 for classes and Canvas deadlines: the same home key, checked in the route
  '/api/home/school',
])

/**
 * Kero Office is a desktop app (and a phone PWA); in a computer's browser the site is the official
 * page with the downloads. Not a security boundary — Clerk still guards every page and API — just
 * where each client lands:
 *  - the desktop shell opens /live?client=desktop once; that sets a long-lived cookie in its webview
 *  - phones (the installed PWA and its Web Push) pass by user agent
 *  - the installed PWA starts at /live?client=pwa (manifest start_url), so an iPad, whose Safari
 *    sends a Mac user agent, opens the office from its Home Screen too
 *  - anyone can use ?client=web to open the office in a browser on purpose (debugging, an iPad)
 */
const CLIENT_COOKIE = 'kero_client'
const APP_PAGES = /^\/(live|mail|revenue|engine|login|sso-callback)(\/|$)/
const MOBILE = /Mobile|Android|iPhone|iPad|iPod/i

function isAppClient(req: NextRequest): boolean {
  if (req.cookies.get(CLIENT_COOKIE)?.value) return true
  return MOBILE.test(req.headers.get('user-agent') ?? '')
}

export default clerkMiddleware(async (auth, req) => {
  const url = req.nextUrl
  const path = url.pathname

  // ?client=desktop|web: remember it, then load the same page without the parameter.
  const client = url.searchParams.get('client')
  if (client && /^[a-z]{1,12}$/.test(client)) {
    const clean = url.clone()
    clean.searchParams.delete('client')
    const res = NextResponse.redirect(clean)
    res.cookies.set(CLIENT_COOKIE, client, { maxAge: 400 * 86_400, httpOnly: true, secure: true, sameSite: 'lax', path: '/' })
    return res
  }

  // Asset files under /live (models, sprites, the login art) are never redirected.
  const isPage = !/\.[a-z0-9]+$/i.test(path)
  if (isPage) {
    const app = isAppClient(req)
    if ((path === '/' || path === '/en') && app) return NextResponse.redirect(new URL('/live', url))
    if (APP_PAGES.test(path) && !app) return NextResponse.redirect(new URL('/', url))
  }

  if (!isPublicRoute(req)) {
    await auth.protect()
  }
})

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|apple-touch-icon.png|icons/).*)'],
}
