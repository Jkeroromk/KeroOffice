'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { tidyText } from '@/lib/mail/text'
import { PREVIEWABLE } from '@/lib/mail/attachments'
import { type Attachment, type FileStatus, attachmentStatus, attachmentUrl, fileSize, requestAttachment } from './api'
import { Glyph } from './Chrome'
import { t as tr, tx, useLang } from '@/lib/live/i18n'

// The reader's body: the original HTML in a locked-down frame (no scripts, no
// forms), or tidied plain text; plus attachments.
//
// Remote images load through Kero Office's own image proxy (/api/mail/img), like
// Gmail does: the sender never sees your IP address or browser, and 1x1
// tracking pixels are dropped before anything is fetched.

const REMOTE = /<img[^>]+src\s*=\s*["']?\s*(https?:)?\/\/|url\(\s*["']?\s*(https?:)?\/\/|background\s*=\s*["']?\s*https?:/i

export const hasRemoteImages = (html: string) => REMOTE.test(html)

const proxied = (u: string) => {
  const abs = u.trim().startsWith('//') ? `https:${u.trim()}` : u.trim()
  return /^https?:\/\//i.test(abs) ? `/api/mail/img?u=${encodeURIComponent(abs)}` : u
}
const proxyCss = (css: string) =>
  css.replace(/url\(\s*(['"]?)\s*((?:https?:)?\/\/[^'")\s]+)\s*\1\s*\)/gi, (_m, _q, u: string) => `url("${proxied(u)}")`)

const isPixel = (img: HTMLImageElement) => {
  const w = img.getAttribute('width')
  const h = img.getAttribute('height')
  const st = (img.getAttribute('style') ?? '').replace(/\s/g, '').toLowerCase()
  const tiny = (v: string | null) => v !== null && /^[01](px)?$/.test(v.trim())
  return (tiny(w) && tiny(h)) || /(width:[01]px.*height:[01]px|height:[01]px.*width:[01]px|display:none)/.test(st)
}

/**
 * Drop anything active; with images on, point every remote image at the proxy and drop
 * tracking pixels.
 */
function cleanHtml(html: string, images: boolean): string {
  if (typeof DOMParser === 'undefined') return html
  const doc = new DOMParser().parseFromString(html, 'text/html')
  // Parsed, not pattern-matched: scripts, frames, plugins and forms go, and so do event
  // handlers and javascript: links. The frame's sandbox and CSP block scripts as well.
  doc.querySelectorAll('script, noscript, iframe, frame, frameset, object, embed, applet, form, base, meta[http-equiv]').forEach((el) => el.remove())
  doc.querySelectorAll('*').forEach((el) => {
    for (const { name, value } of Array.from(el.attributes)) {
      if (/^on/i.test(name) || (/^(href|src|action|formaction|xlink:href)$/i.test(name) && /^\s*(javascript|vbscript):/i.test(value))) el.removeAttribute(name)
    }
  })
  // Remote stylesheets and fonts stay off (they are not needed to read mail).
  doc.querySelectorAll('link').forEach((el) => el.remove())
  if (images) proxyImages(doc)
  return (doc.head?.innerHTML ?? '') + (doc.body?.innerHTML ?? '')
}

/** Point every remote image at the proxy; drop tracking pixels. */
function proxyImages(doc: Document) {
  doc.querySelectorAll('img').forEach((img) => {
    if (isPixel(img)) return img.remove()
    img.removeAttribute('srcset')
    const src = img.getAttribute('src')
    if (src) img.setAttribute('src', proxied(src))
  })
  doc.querySelectorAll('source[srcset]').forEach((el) => el.remove())
  doc.querySelectorAll('[background]').forEach((el) => el.setAttribute('background', proxied(el.getAttribute('background') ?? '')))
  doc.querySelectorAll('[style]').forEach((el) => el.setAttribute('style', proxyCss(el.getAttribute('style') ?? '')))
  doc.querySelectorAll('style').forEach((el) => (el.textContent = proxyCss(el.textContent ?? '')))
}

function frameDoc(html: string, images: boolean): string {
  const body = cleanHtml(html, images)
  const csp = `default-src 'none'; img-src data: ${images ? "'self'" : ''}; style-src 'unsafe-inline'; font-src data:`
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><base target="_blank"><style>
html{background:#fff;color:#1a1a1a;color-scheme:light}
body{margin:0;padding:18px 20px;font:14px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;overflow-wrap:break-word;overflow-x:auto}
img{max-width:100%;height:auto}
table{max-width:100%}
pre{white-space:pre-wrap}
a{color:#0b78c2}
blockquote{margin:0 0 0 .6em;padding-left:.8em;border-left:3px solid #ddd;color:#555}
</style></head><body>${body}</body></html>`
}

// In the desktop app (Tauri) a new window is handed to the system browser by
// the shell; in a browser tab it is a normal new tab.
function openLink(href: string) {
  if (!/^(https?:|mailto:|tel:)/i.test(href)) return
  const w = window.open(href, '_blank', 'noopener,noreferrer')
  // Popup blocked (or an old desktop shell): fall back to a plain link click.
  if (!w) {
    const a = document.createElement('a')
    a.href = href
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    document.body.appendChild(a)
    a.click()
    a.remove()
  }
}

export function HtmlFrame({ html, images }: { html: string; images: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const [height, setHeight] = useState(240)
  const doc = useMemo(() => frameDoc(html, images), [html, images])

  const measure = () => {
    const d = ref.current?.contentDocument
    if (d?.documentElement) setHeight(Math.max(80, Math.ceil(d.documentElement.scrollHeight)))
  }

  // Wired through React's onLoad (attached before the frame starts loading, so
  // a fast srcdoc load is never missed).
  const onLoad = () => {
    const d = ref.current?.contentDocument
    if (!d) return
    measure()
    // Every link opens outside Kero Office; the frame itself never navigates.
    d.addEventListener('click', (e) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a) return
      e.preventDefault()
      openLink(a.href)
    })
    d.querySelectorAll('img').forEach((img) => img.addEventListener('load', measure))
    observer.current?.disconnect()
    if (typeof ResizeObserver !== 'undefined' && d.body) {
      observer.current = new ResizeObserver(measure)
      observer.current.observe(d.body)
    }
  }

  useEffect(() => () => observer.current?.disconnect(), [])

  return (
    <iframe
      ref={ref}
      className="hm-html"
      title={tr('邮件正文')}
      // No allow-scripts / allow-forms: the email can show itself and nothing else.
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={doc}
      onLoad={onLoad}
      style={{ height }}
    />
  )
}

const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g

export function TextBody({ text }: { text: string }) {
  const tidy = useMemo(() => tidyText(text), [text])
  if (!tidy) return <article className="hm-body">{tr('（这封邮件没有文字内容）')}</article>
  // Web addresses become links (opened outside Kero Office, like in the HTML view).
  const parts = tidy.split(URL_RE)
  return (
    <article className="hm-body">
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <a
            key={i}
            href={p}
            className="hm-link"
            onClick={(e) => {
              e.preventDefault()
              openLink(p)
            }}
          >
            {p.length > 70 ? `${p.slice(0, 60)}…` : p}
          </a>
        ) : (
          p
        ),
      )}
    </article>
  )
}

export type Preview = { url: string; mime: string; filename: string }

const STATUS_TEXT: Partial<Record<FileStatus | 'timeout', string>> = {
  unavailable: '这个附件没有存下来',
  failed: '没取到，等一下再试',
  too_large: '超过 20 MB，请去原邮箱下载',
  timeout: 'NAS 没回应，可能在休息',
}

function kindIcon(mime: string) {
  return mime.startsWith('image/') ? 'image' : 'file'
}

export function Attachments({ id, items, onPreview }: { id: string; items: Attachment[]; onPreview: (p: Preview) => void }) {
  const files = items.filter((a) => !a.inline)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [note, setNote] = useState<Record<string, string>>({})
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [id])

  if (files.length === 0) return null

  const show = (a: Attachment) => {
    const url = attachmentUrl(id, a.part)
    if (PREVIEWABLE.has(a.mime)) return onPreview({ url, mime: a.mime, filename: a.filename })
    const link = document.createElement('a')
    link.href = url
    link.download = a.filename
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  const open = async (a: Attachment) => {
    if (busy[a.part]) return
    setNote((n) => ({ ...n, [a.part]: '' }))
    setBusy((b) => ({ ...b, [a.part]: true }))
    try {
      let s = await requestAttachment(id, a.part)
      for (let i = 0; s === 'pending' && i < 40 && alive.current; i++) {
        await new Promise((r) => setTimeout(r, 1500))
        s = await attachmentStatus(id, a.part)
      }
      if (!alive.current) return
      if (s === 'ready') show(a)
      else setNote((n) => ({ ...n, [a.part]: tr(STATUS_TEXT[s === 'pending' ? 'timeout' : s] ?? '没取到') }))
    } catch {
      setNote((n) => ({ ...n, [a.part]: tr('没取到，等一下再试') }))
    } finally {
      if (alive.current) setBusy((b) => ({ ...b, [a.part]: false }))
    }
  }

  return (
    <section className="hm-files" aria-label={tr('附件')}>
      <div className="hm-files-head">
        <Glyph name="clip" size={13} /> {tr('{n} 个附件', { n: files.length })}
      </div>
      <div className="hm-files-grid">
        {files.map((a) => (
          <button key={a.part} className="hm-file" onClick={() => open(a)} disabled={busy[a.part]} title={a.filename}>
            <span className="hm-file-icon">
              <Glyph name={kindIcon(a.mime)} size={16} />
            </span>
            <span className="hm-file-main">
              <span className="hm-file-name">{a.filename}</span>
              <span className="hm-file-meta">
                {busy[a.part] ? tr('正在取…') : note[a.part] || [fileSize(a.size), PREVIEWABLE.has(a.mime) ? tr('点开预览') : tr('点击下载')].filter(Boolean).join(' · ')}
              </span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function PreviewModal({ preview, onClose }: { preview: Preview; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="hm-modal" role="dialog" aria-modal="true" aria-label={preview.filename} onClick={onClose}>
      <div className="hm-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="hm-modal-head">
          <span className="hm-modal-title">{preview.filename}</span>
          <a className="hm-icon-btn" href={preview.url} target="_blank" rel="noopener noreferrer" aria-label={tr('在新窗口打开')} title={tr('在新窗口打开')}>
            <Glyph name="open" />
          </a>
          <a className="hm-icon-btn" href={preview.url} download={preview.filename} aria-label={tr('下载')} title={tr('下载')}>
            <Glyph name="download" />
          </a>
          <button className="hm-icon-btn" onClick={onClose} aria-label={tr('关闭')} title={tr('关闭')}>
            <Glyph name="close" />
          </button>
        </div>
        <div className="hm-modal-body">
          {preview.mime === 'application/pdf' ? (
            <iframe className="hm-modal-pdf" src={preview.url} title={preview.filename} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="hm-modal-img" src={preview.url} alt={preview.filename} />
          )}
        </div>
      </div>
    </div>
  )
}
