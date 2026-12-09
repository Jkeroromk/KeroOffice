import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/mail/owner'
import { IMAGE_TYPES, MAX_UPLOAD, classesFromFile, classesFromIcs } from '@/lib/school/import'

// POST /api/school/classes/import  (multipart, field "file")  →  { classes, note? } | { error }
// 上传课表 (lib/school/import.ts): reads a schedule screenshot, PDF or .ics file and returns the weekly classes it
// found. Saves nothing: the 课表 sheet shows them to tick, then adds each with POST /api/school/classes.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const userId = await requireUser()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!file || typeof file === 'string') return NextResponse.json({ error: '没收到文件' }, { status: 400 })
  if (file.size > MAX_UPLOAD) return NextResponse.json({ error: '文件太大了，10 MB 以内' }, { status: 413 })
  const name = (file.name ?? '').toLowerCase()
  const bytes = Buffer.from(await file.arrayBuffer())
  const type = file.type || (name.endsWith('.pdf') ? 'application/pdf' : '')

  const out =
    name.endsWith('.ics') || type === 'text/calendar'
      ? classesFromIcs(bytes.toString('utf8'))
      : type === 'application/pdf' || (IMAGE_TYPES as readonly string[]).includes(type)
        ? await classesFromFile(bytes, type)
        : { error: '只认截图（PNG/JPG）、PDF 和 .ics 日历文件' }
  return NextResponse.json(out, { status: 'error' in out ? 422 : 200, headers: { 'cache-control': 'private, no-store' } })
}
