import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

// The animals' GLBs are cached for a day under fixed names, so a new model would not show until the
// cache ran out. Each URL carries a short hash of its file (?v=…): a changed file is a new URL at once,
// an unchanged one stays cached across deploys.
function fileHashes(dir) {
  const out = {}
  for (const f of readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith('.glb'))) {
    out[f] = createHash('sha1').update(readFileSync(new URL(dir + f, import.meta.url))).digest('hex').slice(0, 10)
  }
  return out
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: {
    NEXT_PUBLIC_LIVE_CHAR_HASHES: JSON.stringify(fileHashes('./public/live/characters/')),
  },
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
