// Attachment list stored on MailMessage.attachments (JSON), as reported by
// mail-sync (from IMAP BODYSTRUCTURE) or mail-inbound (support@ mail).

export type AttachmentInfo = { part: string; filename: string; mime: string; size: number; inline: boolean }

export const MAX_HTML_CHARS = 700_000

export function parseAttachments(v: unknown): AttachmentInfo[] | null {
  if (!Array.isArray(v)) return null
  const out: AttachmentInfo[] = []
  for (const a of v.slice(0, 50)) {
    if (!a || typeof a !== 'object') continue
    const r = a as Record<string, unknown>
    const part = typeof r.part === 'string' && /^[0-9A-Za-z.]{1,40}$/.test(r.part) ? r.part : null
    if (!part) continue
    out.push({
      part,
      filename: typeof r.filename === 'string' && r.filename.trim() ? r.filename.trim().slice(0, 200) : `附件 ${part}`,
      mime: typeof r.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(r.mime) ? r.mime.toLowerCase() : 'application/octet-stream',
      size: typeof r.size === 'number' && Number.isFinite(r.size) && r.size >= 0 ? Math.round(r.size) : 0,
      inline: r.inline === true,
    })
  }
  return out
}

export const parseHtml = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_HTML_CHARS ? v : null

/** Types that are safe to show inline from Kero Office's own origin. Everything else downloads. */
export const PREVIEWABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'application/pdf'])
