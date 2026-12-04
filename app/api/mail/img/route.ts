import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/mail/owner'
import { publicHttpUrl, safeRequest, type SafeResponse } from '@/lib/net/safe-fetch'

// GET /api/mail/img?u=<remote image URL>
// Image proxy for the mail reader, like Gmail's: the sender's server sees
// Vercel, not your IP address, location or browser. Owner only (so it is not an
// open proxy); public web hosts only — checked on the address each host really
// resolves to, every redirect hop again (lib/net/safe-fetch.ts), so a mail cannot
// point the server at a home network or cloud metadata; images only, size-capped,
// and served so nothing can run on Kero Office's origin.

export const runtime = 'nodejs'

const MAX_BYTES = 8_000_000
const IMAGE_TYPES = /^image\/(png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|svg\+xml)$/i

const blocked = (status = 404) =>
  new NextResponse(null, { status, headers: { 'cache-control': 'private, max-age=600' } })

export async function GET(req: NextRequest) {
  const userId = await requireOwner()
  if (!userId) return blocked(401)

  let url = publicHttpUrl(new URL(req.url).searchParams.get('u') ?? '')
  if (!url) return blocked(400)

  // Follow up to 3 redirects by hand, checking every hop.
  let res: SafeResponse | null = null
  let type = ''
  for (let hop = 0; hop < 4 && url; hop++) {
    try {
      res = await safeRequest(url, {
        timeoutMs: 8_000,
        maxBytes: MAX_BYTES,
        headers: {
          accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5',
          'user-agent': 'Mozilla/5.0 (compatible; KeroOffice-ImageProxy/1.0)',
        },
        // Not an image, or says it is too big: stop before reading the body.
        accept: (status, h) => {
          if (status >= 300 && status < 400) return false
          type = (h['content-type'] ?? '').split(';')[0].trim().toLowerCase()
          return status >= 200 && status < 300 && IMAGE_TYPES.test(type) && Number(h['content-length'] ?? 0) <= MAX_BYTES
        },
      })
    } catch (e) {
      return blocked(e instanceof Error && e.name === 'TooLargeError' ? 413 : 502)
    }
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      url = publicHttpUrl(new URL(res.headers.location, url).toString())
      res = null
      continue
    }
    break
  }
  if (!res || res.status < 200 || res.status >= 300) return blocked(res ? 404 : 400)
  if (!IMAGE_TYPES.test(type)) return blocked(415)
  if (!res.body.length) return blocked(413)
  const size = res.body.length
  const bytes = new Uint8Array(res.body)

  return new NextResponse(bytes.buffer as ArrayBuffer, {
    headers: {
      'content-type': type,
      'content-length': String(size),
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
      // Opened directly (e.g. an SVG), nothing in it can run.
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'content-disposition': 'inline',
    },
  })
}
