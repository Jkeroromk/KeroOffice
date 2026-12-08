import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

// The character GLBs keep the same names when they are replaced, and browsers (and the desktop app's
// webview) keep them for a day plus a week of stale-while-revalidate (headers below). So each URL
// carries a short hash of the file (?v=…): a new model is a new URL, an unchanged one stays cached.
function charVersions() {
  const dir = 'public/live/characters'
  const v = {}
  for (const f of readdirSync(dir)) {
    if (f.endsWith('.glb')) v[f.slice(0, -4)] = createHash('sha1').update(readFileSync(`${dir}/${f}`)).digest('hex').slice(0, 10)
  }
  return JSON.stringify(v)
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { KERO_CHAR_V: charVersions() },
  experimental: {
    optimizePackageImports: ['@clerk/nextjs'],
  },
  // Kero Office's 3D assets: cache a day, then refresh in the background.
  async headers() {
    const cache = [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }]
    // Every response: no framing by other sites (clickjacking on approve / unsubscribe / send),
    // no MIME sniffing, no full URLs leaking to other sites, no camera / mic / location, https only.
    // The CSP here only limits framing, plugins and <base> (not forms: Clerk's sign-in must keep working); scripts are left to Clerk and Next.
    const security = [
      { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'" },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
      { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
    ]
    return [
      { source: '/:path*', headers: security },
      { source: '/live/characters/:file*', headers: cache },
      { source: '/live/furniture/:file*', headers: cache },
      { source: '/live/lineup.webp', headers: cache },
    ]
  },
};

export default nextConfig;
