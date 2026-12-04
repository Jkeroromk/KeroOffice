import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'

/**
 * Server-side requests to URLs that came from someone else (an image in an email, a
 * List-Unsubscribe link). The name of a host says nothing about where it points: a mail can
 * carry http://anything.example/ whose DNS answer is 127.0.0.1, 10.0.0.5 (a NAS) or
 * 169.254.169.254 (cloud metadata). So every address a host resolves to is checked, and the
 * connection goes to that checked address (the check runs inside the socket's own DNS lookup,
 * so a second, different DNS answer cannot slip in between). Redirects are never followed here;
 * callers check each hop again.
 */

const BLOCKED = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT (also Tailscale)
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private (home LAN, the NAS)
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const)
  BLOCKED.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['100::', 64], // discard
  ['2001:db8::', 32], // documentation
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const)
  BLOCKED.addSubnet(net, bits, 'ipv6')

/** True for any address a request from the server must not reach. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return BLOCKED.check(address, 'ipv4')
  if (family !== 6) return true
  const a = address.toLowerCase()
  // IPv4 carried inside IPv6 (::ffff:10.0.0.1, ::ffff:a00:1, NAT64 64:ff9b::a00:1): check the IPv4 inside
  const embedded = /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(a)
  if (embedded) {
    if (embedded[1]) return BLOCKED.check(embedded[1], 'ipv4')
    const hi = parseInt(embedded[2], 16)
    const lo = parseInt(embedded[3], 16)
    return BLOCKED.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, 'ipv4')
  }
  if (/^::ffff:|^64:ff9b:/.test(a)) return true // any other mapped form we do not parse
  return BLOCKED.check(a, 'ipv6')
}

export class BlockedAddressError extends Error {
  name = 'BlockedAddressError'
}

type Lookup = typeof dnsLookup

/** A dns.lookup that refuses hosts resolving to any blocked address (all answers are checked). */
export function guardedLookup(resolve: Lookup = dnsLookup) {
  return ((hostname: string, options: any, callback: any) => {
    if (typeof options === 'function') {
      callback = options
      options = {}
    }
    const opts = typeof options === 'number' ? { family: options } : options ?? {}
    resolve(hostname, { ...opts, all: true, verbatim: true }, (err: NodeJS.ErrnoException | null, addrs: LookupAddress[]) => {
      if (err) return callback(err)
      const list = Array.isArray(addrs) ? addrs : []
      if (!list.length) return callback(new BlockedAddressError(`${hostname}: no address`))
      const bad = list.find((a) => isBlockedAddress(a.address))
      if (bad) return callback(new BlockedAddressError(`${hostname} resolves to a private address`))
      if (opts.all) return callback(null, list)
      callback(null, list[0].address, list[0].family)
    })
  }) as Lookup
}

/** Hosts that are never fetched, whatever they resolve to (names that only exist inside a network). */
export function publicHttpUrl(raw: string, protocols: string[] = ['https:', 'http:']): URL | null {
  try {
    const u = new URL(raw)
    if (!protocols.includes(u.protocol) || u.username || u.password) return null
    const host = u.hostname.toLowerCase()
    // literal IPs are not used by real senders; refusing them also covers decimal / hex IPv4 forms
    if (!host.includes('.') || isIP(host.replace(/^\[|\]$/g, '')) || /^[\d.]+$/.test(host) || /^0x/i.test(host)) return null
    if (/(^|\.)(localhost|local|internal|lan|home|corp|intranet|home\.arpa|ts\.net)$/.test(host)) return null
    if (u.port && !['80', '443'].includes(u.port)) return null
    return u
  } catch {
    return null
  }
}

export type SafeResponse = { status: number; headers: Record<string, string>; body: Buffer }

export class TooLargeError extends Error {
  name = 'TooLargeError'
}

/**
 * One request, no redirects followed, the body read up to maxBytes. Throws BlockedAddressError
 * when the host points inside a private network, TooLargeError past maxBytes.
 * `accept` sees the status and headers before the body is read; false = stop and return no body.
 */
export function safeRequest(
  url: URL,
  opts: {
    method?: 'GET' | 'POST'
    headers?: Record<string, string>
    body?: string
    timeoutMs?: number
    maxBytes?: number
    accept?: (status: number, headers: Record<string, string>) => boolean
    lookup?: Lookup
  } = {},
): Promise<SafeResponse> {
  const { method = 'GET', headers = {}, body, timeoutMs = 8_000, maxBytes = 8_000_000, accept } = opts
  const lib = url.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method,
        headers: body != null ? { ...headers, 'content-length': String(Buffer.byteLength(body)) } : headers,
        lookup: guardedLookup(opts.lookup),
        agent: false, // a fresh connection, so the guarded lookup always runs
        timeout: timeoutMs,
      },
      (res) => {
        const h: Record<string, string> = {}
        for (const [k, v] of Object.entries(res.headers)) if (v != null) h[k] = Array.isArray(v) ? v.join(', ') : String(v)
        const status = res.statusCode ?? 0
        if (accept && !accept(status, h)) {
          res.destroy()
          return resolve({ status, headers: h, body: Buffer.alloc(0) })
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size > maxBytes) {
            res.destroy()
            reject(new TooLargeError('response too large'))
            return
          }
          chunks.push(c)
        })
        res.on('end', () => resolve({ status, headers: h, body: Buffer.concat(chunks) }))
        res.on('error', reject)
      },
    )
    const overall = setTimeout(() => req.destroy(new Error('timeout')), timeoutMs + 2_000)
    req.on('close', () => clearTimeout(overall))
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    if (body != null) req.write(body)
    req.end()
  })
}
