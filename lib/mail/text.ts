// Plain-text helpers shared by the reader (client) and the server. Pure, no deps.

const NAMED: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'",
  bull: '•', middot: '·', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™',
  zwnj: '', zwj: '', shy: '', ensp: ' ', emsp: ' ', thinsp: ' ', times: '×', euro: '€',
  pound: '£', yen: '¥', cent: '¢', deg: '°', laquo: '«', raquo: '»',
}

/** Decode HTML entities (&bull; &#160; &#x2192; ...). Unknown names are left as they are. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return m
      if (code === 0xa0) return ' '
      if (code === 0x200c || code === 0x200b || code === 0xad || code === 0x34f) return ''
      return String.fromCodePoint(code)
    }
    const v = NAMED[e.toLowerCase()]
    return v === undefined ? m : v
  })
}

// Some senders (Canva, booking sites...) put raw HTML in the text/plain part.
const HTMLISH = /<(!doctype|html|body|table|div|p|br|strong|b|a|span|td|tr|img|style|font)[\s>/]/i

function stripTags(s: string): string {
  const doc = /<(!doctype|html|body|table)\b/i.test(s)
  // Repeated until nothing changes, so nested pieces cannot rebuild a tag. The result is
  // plain text (React escapes it), so this only keeps previews clean.
  let t = s
  let prev: string
  do {
    prev = t
    t = t.replace(/<!--[\s\S]*?--!?>/g, ' ').replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
  } while (t !== prev)
  if (doc) t = t.replace(/\s+/g, ' ') // a full HTML document: its newlines mean nothing
  t = t
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|table|blockquote|section|article)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
  do {
    prev = t
    t = t.replace(/<\/?[a-z!][^>]*>/gi, '')
  } while (t !== prev)
  return t
}

/** One clean line for list previews. */
export function snippetText(s: string): string {
  return decodeEntities(HTMLISH.test(s) ? stripTags(s) : s)
    .replace(/[\u200b-\u200d\u2060\ufeff\u034f\u00ad]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Make a stored plain-text body pleasant to read: decode stray entities, drop
 * invisible preheader padding, trim lines, and collapse the blank line that a
 * crude HTML-to-text conversion leaves after every line.
 */
// CSS that some clients (Yahoo on iPhone when forwarding) leave in the text part:
// "#yiv123 td {border:0;} ...". Only removed when there is clearly a lot of it.
const CSS_RULE = new RegExp(String.raw`(?<=^|[\s}])[#.@*\w][^{}<>\n]{0,300}\{(?:[^{}]{0,2000}:[^{}]{0,2000}|\s*)\}`, 'g')
function stripCss(s: string): string {
  const hits = s.match(CSS_RULE)
  return hits && hits.length >= 5 ? s.replace(CSS_RULE, '') : s
}

export function tidyText(raw: string): string {
  const src = stripCss(raw.replace(/\r\n?/g, '\n'))
  let s = decodeEntities(HTMLISH.test(src) ? stripTags(src) : src)
    .replace(/[​-‍⁠﻿͏­]/g, '')
    .replace(/[ \t ]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const lines = s.split('\n')
  const text = lines.filter((l) => l).length
  const blank = lines.length - text
  // Nearly every line followed by a blank one: it was double-spaced by the converter.
  if (text > 12 && blank >= text * 0.7) s = s.replace(/\n\n/g, '\n')
  return s
}

/** HTML → readable text (for summaries, search and the text fallback). */
export function htmlToText(html: string): string {
  return tidyText(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|head|title)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/\s+/g, ' ') // source newlines mean nothing in HTML
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|table|blockquote|section|article)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '• ')
      .replace(/<[^>]+>/g, ' '),
  )
}
