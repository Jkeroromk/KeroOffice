'use client'
import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Account,
  Detail,
  ListItem,
  Unread,
  View,
  accountName,
  askMuse,
  avatarSlot,
  bulkPatch,
  markAllRead,
  applyCategoryStep,
  updateCategory,
  createCategory,
  deleteCategory,
  type Category,
  getMessage,
  initial,
  listMessages,
  patchMessage,
  requestBody,
  sortAccounts,
  when,
} from './api'
import { ALL_BOXES, Bee, BoxPills, Glyph, MORE_ITEMS, MailTop, ManageSheet, OfficeNav, ResizeHandle, SPACE_ITEMS, Sidebar, usePaneWidth, viewHref } from './Chrome'
import { snippetText } from '@/lib/mail/text'
import { Attachments, HtmlFrame, type Preview, PreviewModal, TextBody } from './MailBody'
import { Reply } from './Reply'
import { t as tr, tx, useLang } from '@/lib/live/i18n'

const VIEW_NAMES: Record<View, string> = {
  people: '来自人的邮件',
  action: '要回的',
  notify: '通知',
  promo: '推广',
  inbox: '收件箱',
  starred: '星标',
  sent: '已发送',
  junk: '垃圾邮件',
  trash: '垃圾箱',
}
const VIEWS = Object.keys(VIEW_NAMES) as View[]
const HOT_LABELS = new Set(['Lock 用户', 'Apple 审核'])
// Labels the 分拣筐 already say (or bookkeeping ones): never shown as a tag on a row.
const QUIET_LABELS = new Set(['archived', '已处理', '需要处理', '通知', '推广', '人'])

/** At most one small tag per row: 要回的 outside that list, else the most telling label (your categories first). */
function rowTag(m: ListItem, view: View, label: string | null): { text: string; hot: boolean } | null {
  if (view !== 'action' && m.labels.includes('需要处理') && !m.repliedAt) return { text: tr('要回的'), hot: true }
  const l = m.labels.find((x) => !QUIET_LABELS.has(x) && x !== label)
  return l ? { text: l, hot: HOT_LABELS.has(l) } : null
}

function Avatar({ name, addr, size = 34 }: { name: string | null; addr: string; size?: number }) {
  return (
    <span className={`hm-avatar av-${avatarSlot(addr)}`} style={{ width: size, height: size, flexBasis: size, fontSize: size * 0.4 }} aria-hidden="true">
      {initial(name, addr)}
    </span>
  )
}

export default function MailApp() {
  useLang()
  const params = useSearchParams()
  const initialView = (VIEWS as string[]).includes(params.get('view') ?? '') ? (params.get('view') as View) : 'people'

  const [view, setView] = useState<View>(initialView)
  const [label, setLabel] = useState<string | null>(params.get('label'))
  const [categories, setCategories] = useState<Category[]>([])
  // new category, or editing one (id set)
  const [catForm, setCatForm] = useState<null | { id?: string; name: string; prompt: string; busy: boolean; note: string | null }>(null)
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [accounts, setAccounts] = useState<Account[]>([])
  const [accountUnread, setAccountUnread] = useState<Record<string, number> | null>(null)
  // Which mailbox is shown: an account id, 'all', or null until the saved choice is read.
  // 'auto' = nothing saved yet: the first mailbox (Gmail) once the list is known.
  const [box, setBox] = useState<string | null>(null)
  const [unread, setUnread] = useState<Unread | null>(null)
  const [items, setItems] = useState<ListItem[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [bodyState, setBodyState] = useState<'idle' | 'fetching' | 'upgrading' | 'norich' | 'unavailable'>('idle')
  // Remote images: through Kero Office's proxy, on by default
  const [images, setImages] = useState(true)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [museState, setMuseState] = useState<'idle' | 'busy' | 'off' | 'failed'>('idle')
  const [museOn, setMuseOn] = useState(false)
  // the reader shows a row's header before its full message arrives
  const [partial, setPartial] = useState(false)
  // 管理收件台 sheet, and the phone's search field (behind the magnifier)
  const [manage, setManage] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const side = usePaneWidth('side', 232, 196, 320)
  const list = usePaneWidth('list', 400, 300, 680)

  useEffect(() => {
    let saved: string | null = params.get('box')
    if (!saved) {
      try {
        saved = localStorage.getItem('kero:box')
      } catch {}
    }
    setBox(saved || 'auto')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Debounced search
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300)
    return () => clearTimeout(t)
  }, [q])

  const load = useCallback(
    async (more = false) => {
      setLoading(true)
      setError(null)
      try {
        const account = box && box !== ALL_BOXES && box !== 'auto' ? box : null
        const res = await listMessages({ view, label, q: query, cursor: more ? cursor : null, account })
        setAccounts(res.accounts)
        if (res.accountUnread) setAccountUnread(res.accountUnread)
        if (res.categories) setCategories(res.categories)
        // First visit: open the first mailbox rather than everything mixed together.
        // A saved mailbox that no longer exists falls back the same way.
        const known = res.accounts.some((a) => a.id === box)
        if (box === 'auto' || (box !== ALL_BOXES && !known && res.accounts.length > 0)) {
          const first = sortAccounts(res.accounts)[0]
          if (first) {
            setBox(first.id)
            return
          }
        }
        setMuseOn(res.muse === true)
        if (res.unread) setUnread(res.unread)
        setItems((prev) => (more ? [...prev, ...res.messages] : res.messages))
        setCursor(res.nextCursor)
      } catch (e) {
        setError(String(e))
      } finally {
        setLoading(false)
      }
    },
    [view, label, query, cursor, box],
  )

  useEffect(() => {
    if (box === null) return
    load(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, label, query, box])

  // New mail shows up without a reload.
  useEffect(() => {
    const t = setInterval(() => load(false), 60_000)
    return () => clearInterval(t)
  }, [load])

  const labels = useMemo(() => {
    const counts = new Map<string, number>()
    for (const m of items) for (const l of m.labels) if (l !== 'archived') counts.set(l, (counts.get(l) ?? 0) + 1)
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [items])

  const updateItem = (id: string, patch: Partial<ListItem>) =>
    setItems((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)))

  const stopPoll = () => {
    if (pollRef.current) clearTimeout(pollRef.current)
    pollRef.current = null
  }
  useEffect(() => stopPoll, [])

  // ── Multi-select, right-click menu, bulk actions ──
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[] } | null>(null)
  const longPress = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean }>({ timer: null, fired: false })
  // Phone swipes (Spark-style): left = delete, right = 已处理 (or read / unread)
  const [swipe, setSwipe] = useState<{ id: string; dx: number } | null>(null)
  const touch = useRef<{ x: number; y: number; dragging: boolean; swallow: boolean }>({ x: 0, y: 0, dragging: false, swallow: false })
  const SWIPE_AT = 90
  const rightAction = (m: ListItem) => (m.labels.includes('需要处理') ? tr('已处理') : m.readAt ? tr('标为未读') : tr('标为已读'))
  // 选择 mode: a tap ticks a row instead of opening it (the phone has no ⌘-click).
  const [picking, setPicking] = useState(false)
  const [readAllState, setAllRead] = useState<{ busy: boolean; note: string | null }>({ busy: false, note: null })
  const stopPicking = () => {
    setSelected(new Set())
    setPicking(false)
  }
  useEffect(() => {
    setSelected(new Set())
    setPicking(false)
    setAnchor(null)
    setMenu(null)
    setAllRead({ busy: false, note: null })
  }, [view, label, query, box])

  /** One tap: everything unread in this list (this mailbox, view, category and search). */
  const readAll = async () => {
    const n = !label && !query && unread && view in unread ? unread[view as keyof Unread] : 0
    if (n > 100 && !window.confirm(tr('把这里的未读邮件全部标为已读？最近 30 天就有 {n} 封。', { n }))) return
    setAllRead({ busy: true, note: null })
    setItems((prev) => prev.map((m) => (m.readAt ? m : { ...m, readAt: new Date().toISOString() })))
    try {
      const account = box && box !== ALL_BOXES && box !== 'auto' ? box : null
      const r = await markAllRead({ view, label, q: query, account })
      setAllRead({ busy: false, note: r.changed ? tr('已标 {n} 封', { n: r.changed }) + (r.more ? tr('，更早的还有，再点一次') : '') : tr('没有未读了') })
    } catch (e) {
      setAllRead({ busy: false, note: null })
      setError(String(e))
    }
    load(false)
  }

  const toggleSelect = (id: string, range: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (range && anchor) {
        const a = items.findIndex((m) => m.id === anchor)
        const b = items.findIndex((m) => m.id === id)
        if (a >= 0 && b >= 0) {
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(items[i].id)
          return next
        }
      }
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setAnchor(id)
  }

  type BulkPatch = { read?: boolean; starred?: boolean; trash?: boolean; archive?: boolean; done?: boolean }
  const bulk = async (ids: string[], patch: BulkPatch) => {
    if (!ids.length) return
    setMenu(null)
    const set = new Set(ids)
    const leaves = patch.trash || patch.archive || (patch.done && view === 'action')
    if (leaves) {
      setItems((prev) => prev.filter((m) => !set.has(m.id)))
      if (selectedId && set.has(selectedId)) {
        setSelectedId(null)
        setDetail(null)
      }
    } else {
      setItems((prev) =>
        prev.map((m) => {
          if (!set.has(m.id)) return m
          const next = { ...m }
          if (patch.read !== undefined) next.readAt = patch.read ? new Date().toISOString() : null
          if (patch.starred !== undefined) next.starred = patch.starred
          if (patch.done !== undefined) {
            const rest = m.labels.filter((l) => l !== '需要处理' && l !== '已处理')
            next.labels = patch.done ? [...rest, '已处理'] : ['需要处理', ...rest]
          }
          return next
        }),
      )
    }
    setSelected(new Set())
    setPicking(false)
    try {
      await bulkPatch(ids, patch)
    } catch (e) {
      setError(String(e))
    }
    load(false)
  }

  // Delete key / Escape / Ctrl+A on the list
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === 'Escape') {
        setMenu(null)
        setSelected(new Set())
        setPicking(false)
      } else if (selected.size && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault()
        bulk(Array.from(selected), { trash: true })
      } else if (selectedId && e.key === 'Delete') {
        e.preventDefault()
        act({ trash: true })
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && items.length) {
        e.preventDefault()
        setSelected(new Set(items.map((m) => m.id)))
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        // j / k: next / previous   e: archive   #: delete   s: star   r: reply   u: back to the list
        const i = items.findIndex((m) => m.id === selectedId)
        const k = e.key
        if (k === 'j' || k === 'k') {
          const next = items[k === 'j' ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1)]
          if (next && next.id !== selectedId) open(next.id)
        } else if (selectedId && detail) {
          if (k === 'e' && detail.account.kind !== 'cloudflare') act({ archive: true })
          else if (k === '#') act({ trash: true })
          else if (k === 's') act({ starred: !detail.starred })
          else if (k === 'r') window.dispatchEvent(new Event('kero:reply'))
          else if (k === 'u') {
            stopPoll()
            setSelectedId(null)
            setDetail(null)
          }
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  const pickBox = (id: string) => {
    setBox(id)
    setLabel(null)
    setSelectedId(null)
    setDetail(null)
    try {
      localStorage.setItem('kero:box', id)
      const url = new URL(window.location.href)
      url.searchParams.delete('box')
      window.history.replaceState(null, '', url.pathname + url.search)
    } catch {}
  }

  const pickCategory = (name: string) => {
    setView('inbox')
    setLabel(name)
    setSelectedId(null)
    setDetail(null)
    try {
      window.history.replaceState(null, '', `/mail?view=inbox&label=${encodeURIComponent(name)}`)
    } catch {}
  }

  const saveCategory = async () => {
    if (!catForm) return
    const editing = categories.find((c) => c.id === catForm.id) ?? null
    setCatForm({ ...catForm, busy: true, note: editing ? tr('正在保存…') : tr('正在创建…') })
    try {
      let cat: Category
      let resort = false
      if (editing) {
        const saved = await updateCategory(editing.id, catForm.name, catForm.prompt)
        cat = { ...editing, name: saved.name, prompt: saved.prompt }
        resort = saved.promptChanged
        setCategories((prev) => prev.map((c) => (c.id === cat.id ? cat : c)))
        if (label === editing.name) setLabel(cat.name)
        // renamed only: nothing to sort again
        if (!resort) {
          setCatForm(null)
          if (label === editing.name) pickCategory(cat.name)
          else load(false)
          return
        }
      } else {
        cat = await createCategory(catForm.name, catForm.prompt)
        setCategories((prev) => [...prev, cat])
      }
      // Sort the last 30 days into it (again, after the sentence changed), a few batches at a time.
      let before: string | null = null
      let seen = 0
      let found = 0
      for (let step = 0; step < 12; step++) {
        const r = await applyCategoryStep(cat.id, before, resort)
        seen += r.processed
        found += r.matched
        setCatForm((f) => (f ? { ...f, note: tr('AI 正在看最近的邮件… 已看 {seen} 封，找到 {found} 封', { seen, found }) } : f))
        if (!r.next) break
        before = r.next
      }
      setCatForm(null)
      pickCategory(cat.name)
    } catch (e) {
      setCatForm((f) => (f ? { ...f, busy: false, note: String((e as Error).message ?? e) } : f))
    }
  }

  const removeCategory = async (c: Category) => {
    if (!window.confirm(tr('删除分类「{name}」？邮件不会被删，只是去掉这个标签。', { name: c.name }))) return
    setCatForm(null)
    setCategories((prev) => prev.filter((x) => x.id !== c.id))
    if (label === c.name) pick('people')
    try {
      await deleteCategory(c.id)
    } catch (e) {
      setError(String(e))
    }
  }

  const pick = (v: View) => {
    setView(v)
    setLabel(null)
    setSelectedId(null)
    setDetail(null)
    try {
      window.history.replaceState(null, '', viewHref(v))
    } catch {}
  }

  // Opening a message felt ~1 s slow: every click waited for a fresh round trip (Vercel function + database, the
  // whole HTML body) before anything showed. Now the reader shows the row's own header and summary at once, a message
  // seen before comes from this cache, and the rows you are likely to open next are fetched ahead of time.
  const cache = useRef(new Map<string, Detail>())
  const inflight = useRef(new Map<string, Promise<Detail>>())
  const openedRef = useRef<string | null>(null)
  const fetchDetail = useCallback((id: string): Promise<Detail> => {
    const running = inflight.current.get(id)
    if (running) return running
    const p = getMessage(id)
      .then((d) => {
        const c = cache.current
        c.delete(id)
        c.set(id, d)
        while (c.size > 40) c.delete(c.keys().next().value as string) // oldest out: bodies can be big
        return d
      })
      .finally(() => inflight.current.delete(id))
    inflight.current.set(id, p)
    return p
  }, [])
  const prefetch = useCallback(
    (id: string | undefined) => {
      if (id && !cache.current.has(id)) fetchDetail(id).catch(() => {})
    },
    [fetchDetail],
  )
  // A change made in the reader (star, 回完了, a draft) keeps the cached copy in step.
  useEffect(() => {
    if (detail && !partial) cache.current.set(detail.id, detail)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail])
  // The top unread rows of a fresh list are the likely next clicks.
  useEffect(() => {
    if (loading) return
    const t = setTimeout(() => items.filter((m) => !m.readAt).slice(0, 3).forEach((m) => prefetch(m.id)), 400)
    return () => clearTimeout(t)
  }, [items, loading, prefetch])
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverPrefetch = (id: string | null) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    if (id) hoverTimer.current = setTimeout(() => prefetch(id), 80)
  }

  const open = async (id: string) => {
    stopPoll()
    openedRef.current = id
    setSelectedId(id)
    setBodyState('idle')
    setMuseState('idle')
    setImages(true)
    // Something to show right away: the cached message, else the row's header and summary while the body comes.
    const cached = cache.current.get(id)
    const row = items.find((m) => m.id === id)
    if (cached) {
      setDetail(cached)
      setPartial(false)
    } else if (row) {
      setDetail({ ...row, toAddrs: [], bodyText: null, bodyHtml: null, attachments: null, richAt: null, trashedAt: null })
      setPartial(true)
    } else {
      setDetail(null)
      setPartial(false)
    }
    if (row && !row.readAt) {
      updateItem(id, { readAt: new Date().toISOString() })
      setUnread((u) => (u && view in u ? { ...u, [view]: Math.max(0, u[view as keyof Unread] - 1) } : u))
      patchMessage(id, { read: true }).catch(() => {})
    }
    // the neighbours are the next j / k or swipe
    const i = items.findIndex((m) => m.id === id)
    if (i >= 0) {
      prefetch(items[i + 1]?.id)
      prefetch(items[i - 1]?.id)
    }
    try {
      // A cached copy is shown already; still look once more (drafts or labels may have changed meanwhile).
      if (cached) cache.current.delete(id)
      const d = await fetchDetail(id)
      if (openedRef.current !== id) return // another message was opened meanwhile
      setDetail(d)
      setPartial(false)
      if (!d.readAt && !row) patchMessage(id, { read: true }).catch(() => {})
      // Headers only (old mail), or text only (HTML not kept yet): fetch the rest.
      if (!d.hasBody || (!d.richAt && d.account.kind !== 'cloudflare')) {
        const r = await requestBody(id)
        if (openedRef.current !== id) return
        if (r.status === 'ready') return
        if (r.status === 'unavailable') return setBodyState(d.hasBody ? 'idle' : 'unavailable')
        setBodyState(r.status === 'upgrading' ? 'upgrading' : 'fetching')
        let tries = 0
        const poll = async () => {
          tries++
          const fresh = await getMessage(id).catch(() => null)
          if (fresh && (fresh.richAt || (!d.hasBody && fresh.hasBody))) {
            cache.current.set(id, fresh)
            setDetail((cur) => (cur?.id === id ? fresh : cur))
            setBodyState('idle')
          } else if (tries < 15) {
            pollRef.current = setTimeout(poll, 2000)
          } else {
            setBodyState(d.hasBody ? 'norich' : 'unavailable')
          }
        }
        pollRef.current = setTimeout(poll, 2000)
      }
    } catch (e) {
      if (openedRef.current === id) setError(String(e))
    }
  }

  // Tapping a push notification opens /mail?m=<id>: show that message.
  useEffect(() => {
    const m = params.get('m')
    if (m) open(m)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const act = async (patch: { read?: boolean; starred?: boolean; trash?: boolean; archive?: boolean; done?: boolean }) => {
    if (!detail) return
    const id = detail.id
    // 回完了 / 归档 / 删除 finish this message: go straight on to the next one (the one below, else the one above).
    const at = items.findIndex((m) => m.id === id)
    const nextId = at >= 0 ? (items[at + 1]?.id ?? items[at - 1]?.id ?? null) : null
    const finishes = patch.done === true || patch.trash || patch.archive
    if (patch.done !== undefined) {
      const labels = detail.labels.filter((l) => l !== '需要处理' && l !== '已处理')
      const next = patch.done ? [...labels, '已处理'] : ['需要处理', ...labels]
      setDetail({ ...detail, labels: next })
      updateItem(id, { labels: next })
      // In the 需要处理 list, a handled message leaves it.
      if (patch.done && view === 'action') setItems((prev) => prev.filter((m) => m.id !== id))
    }
    if (patch.starred !== undefined) {
      setDetail({ ...detail, starred: patch.starred })
      updateItem(id, { starred: patch.starred })
    }
    if (patch.read === false) updateItem(id, { readAt: null })
    if (patch.trash || patch.archive) setItems((prev) => prev.filter((m) => m.id !== id))
    if (finishes) {
      if (nextId) void open(nextId)
      else closeReader()
    }
    try {
      await patchMessage(id, patch)
    } catch (e) {
      setError(String(e))
      load(false)
    }
  }

  const runMuse = async () => {
    if (!detail) return
    const id = detail.id
    setMuseState('busy')
    try {
      await askMuse(id)
      const fresh = await getMessage(id)
      setDetail((cur) => (cur?.id === id ? { ...cur, summary: fresh.summary, labels: fresh.labels, importance: fresh.importance } : cur))
      updateItem(id, { summary: fresh.summary, labels: fresh.labels, importance: fresh.importance })
      setMuseState('idle')
    } catch (e) {
      setMuseState(String(e).includes('not-configured') ? 'off' : 'failed')
    }
  }

  const closeReader = () => {
    stopPoll()
    setSelectedId(null)
    setDetail(null)
  }
  const selectedIndex = items.findIndex((m) => m.id === selectedId)
  const unreadHere = unread && view in unread ? unread[view as keyof Unread] : null
  const boxes = sortAccounts(accounts)
  const current = accounts.find((a) => a.id === box) ?? null
  const totalUnread = Object.values(accountUnread ?? {}).reduce((a, b) => a + b, 0)
  const actionCount = unread?.action ?? 0
  // Phone: the 分拣筐 and your categories in one scrolling row; the rarely used ones at its end.
  const phoneViews = SPACE_ITEMS.filter((s) => s.view !== 'action' || museOn)
  const listTitle = view === 'inbox' && label ? label : tr(VIEW_NAMES[view])
  // 蜜柚 says one plain sentence on top of 要回的 (only there: the other lists stay quiet).
  const beeLine =
    view === 'action' && !label && !query && !loading
      ? items.length
        ? tr('这 {n} 封等你回。回完一封点「回完了」，它就离开这里。', { n: `${items.length}${cursor ? '+' : ''}` })
        : tr('要回的都回完了，休息一下吧。')
      : null

  const searchBox = (
    <label className={`hm-search${searchOpen ? ' open' : ''}`}>
      <Glyph name="search" size={14} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('搜发件人、标题、内容')} aria-label={tr('搜索邮件')} />
    </label>
  )

  return (
    <div
      className={`hm${selectedId ? ' reading' : ''}`}
      style={{ '--side-w': `${side.width}px`, '--list-w': `${list.width}px` } as React.CSSProperties}
    >
      <MailTop
        mood={actionCount ? 'waiting' : 'idle'}
        boxes={<BoxPills accounts={accounts} box={box} accountUnread={accountUnread} onPick={pickBox} />}
        search={
          <>
            {searchBox}
            <button className="hm-icon-btn hm-round hm-phone-only" aria-label={tr('搜索')} aria-pressed={searchOpen} onClick={() => setSearchOpen((v) => !v)}>
              <Glyph name="search" size={17} />
            </button>
          </>
        }
        onManage={() => setManage(true)}
      />
      <div className="hm-main">
      <Sidebar
        current={view}
        unread={unread}
        museOn={museOn}
        onPick={pick}
        categories={categories}
        activeCategory={view === 'inbox' ? label : null}
        onPickCategory={pickCategory}
        onNewCategory={() => setCatForm({ name: '', prompt: '', busy: false, note: null })}
        onManage={() => setManage(true)}
      />
      <ResizeHandle pane={side} label={tr('拖动调整侧栏宽度')} />

      <section className="hm-list hm-panel" aria-label={tr('邮件列表')}>
        <div className="hm-list-head">
          {searchOpen && <div className="hm-phone-only hm-phone-search">{searchBox}</div>}
          <div className="hm-chips hm-phone-only" role="group" aria-label={tr('分拣')}>
            {phoneViews.map((v) => (
              <button key={v.view} aria-pressed={view === v.view} onClick={() => pick(v.view)}>
                {v.view === 'action' ? `${v.emoji} ` : ''}
                {v.name}
                {v.view === 'action' && actionCount ? <span className="hm-chip-n">{actionCount}</span> : null}
              </button>
            ))}
            {categories.map((c) => (
              <button key={c.id} aria-pressed={view === 'inbox' && label === c.name} onClick={() => pickCategory(c.name)}>
                {c.name}
                {c.unread ? <span className="hm-chip-n">{c.unread}</span> : null}
              </button>
            ))}
            {MORE_ITEMS.map((v) => (
              <button key={v.view} className="quiet" aria-pressed={view === v.view} onClick={() => pick(v.view)}>
                {v.name}
              </button>
            ))}
          </div>
          {accounts.some((a) => a.lastError) && (
            <div className="hm-sync-warn" role="status">
              {accounts
                .filter((a) => a.lastError)
                .map((a) => accountName(a))
                .join('、')}{' '}
              {tr('同步出错，邮件可能不是最新的')}
            </div>
          )}
          <div className="hm-list-title">
            <h1>{listTitle}</h1>
            <span className="hm-sub">
              {current ? accountName(current) : box === ALL_BOXES && boxes.length > 1 ? tr('全部邮箱') : ''}
              {unreadHere ? ` · ${tr('{n} 封未读', { n: unreadHere })}` : ''}
            </span>
            <span style={{ flex: 1 }} />
            {readAllState.note && (
              <span className="hm-sub" role="status">
                {readAllState.note}
              </span>
            )}
            {(unreadHere || items.some((m) => !m.readAt)) && view !== 'trash' ? (
              <button className="hm-btn ghost hm-tool" onClick={readAll} disabled={readAllState.busy} title={tr('把这里的未读邮件全部标为已读')}>
                {readAllState.busy ? '…' : tr('全部已读')}
              </button>
            ) : null}
            {items.length > 0 && (
              <button className="hm-btn ghost hm-tool" aria-pressed={picking || selected.size > 0} onClick={() => (picking || selected.size ? stopPicking() : setPicking(true))}>
                {picking || selected.size ? tr('完成') : tr('选择')}
              </button>
            )}
          </div>
          {beeLine && (
            <div className="hm-bee-say">
              <Bee mood={items.length ? 'waiting' : 'done'} size={30} />
              <span className="hm-bubble">{beeLine}</span>
            </div>
          )}
        </div>

        {(selected.size > 0 || picking) && (
          <div className="hm-bulk" role="toolbar" aria-label={tr('批量操作')}>
            <span className="hm-bulk-n">{selected.size ? tr('已选 {n} 封', { n: selected.size }) : tr('点邮件来勾选')}</span>
            <button className="hm-btn ghost" onClick={() => setSelected(new Set(items.map((m) => m.id)))}>
              {tr('全选')}
            </button>
            <span style={{ flex: 1 }} />
            <button className="hm-btn ghost" onClick={() => bulk(Array.from(selected), { read: true })}>
              {tr('已读')}
            </button>
            <button className="hm-btn ghost" onClick={() => bulk(Array.from(selected), { read: false })}>
              {tr('未读')}
            </button>
            {items.some((m) => selected.has(m.id) && m.labels.includes('需要处理')) && (
              <button className="hm-btn ghost" onClick={() => bulk(Array.from(selected), { done: true })}>
                {tr('回完了')}
              </button>
            )}
            <button className="hm-btn ghost" onClick={() => bulk(Array.from(selected), { archive: true })}>
              {tr('归档')}
            </button>
            <button className="hm-btn danger" onClick={() => bulk(Array.from(selected), { trash: true })}>
              {tr('删除')}
            </button>
            <button className="hm-icon-btn" title={tr('取消选择')} aria-label={tr('取消选择')} onClick={stopPicking}>
              <Glyph name="close" />
            </button>
          </div>
        )}
        <div className={`hm-rows${selected.size || picking ? ' selecting' : ''}`}>
          {error && <div className="hm-empty">{tr('没加载出来：')}{error}</div>}
          {!error && !loading && items.length === 0 && (
            <div className="hm-empty">{query ? tr('没有找到匹配的邮件') : tr('这里还没有邮件')}</div>
          )}
          {items.map((m) => (
            <div key={m.id} className="hm-swipe">
              {swipe?.id === m.id && (
                <div className={`hm-swipe-bg ${swipe.dx < 0 ? 'left' : 'right'}${Math.abs(swipe.dx) >= SWIPE_AT ? ' armed' : ''}`} aria-hidden="true">
                  <span>{rightAction(m)}</span>
                  <span>{tr('删除')}</span>
                </div>
              )}
            <button
              className={`hm-row${selectedId === m.id ? ' on' : ''}${selected.has(m.id) ? ' sel' : ''}${m.readAt ? '' : ' unread'}`}
              onClick={(e) => {
                if (touch.current.swallow) {
                  touch.current.swallow = false
                  return
                }
                if (e.metaKey || e.ctrlKey || e.shiftKey || selected.size || picking) return toggleSelect(m.id, e.shiftKey)
                open(m.id)
              }}
              style={swipe?.id === m.id ? { transform: `translateX(${swipe.dx}px)`, transition: 'none' } : undefined}
              onPointerEnter={(e) => e.pointerType === 'mouse' && hoverPrefetch(m.id)}
              onPointerLeave={() => hoverPrefetch(null)}
              onTouchStartCapture={() => prefetch(m.id)}
              onTouchStart={(e) => {
                const t = e.touches[0]
                touch.current = { x: t.clientX, y: t.clientY, dragging: false, swallow: false }
                longPress.current.fired = false
                longPress.current.timer = setTimeout(() => {
                  longPress.current.fired = true
                  toggleSelect(m.id, false)
                  navigator.vibrate?.(10)
                }, 450)
              }}
              onTouchMove={(e) => {
                const t = e.touches[0]
                const dx = t.clientX - touch.current.x
                const dy = t.clientY - touch.current.y
                if (!touch.current.dragging && (Math.abs(dx) > 8 || Math.abs(dy) > 8) && longPress.current.timer) clearTimeout(longPress.current.timer)
                if (!touch.current.dragging && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.5 && !selected.size && !picking) {
                  touch.current.dragging = true
                }
                if (touch.current.dragging) setSwipe({ id: m.id, dx: Math.max(-160, Math.min(160, dx)) })
              }}
              onTouchEnd={(e) => {
                if (longPress.current.timer) clearTimeout(longPress.current.timer)
                if (longPress.current.fired) e.preventDefault() // the long press already selected it
                if (touch.current.dragging) {
                  touch.current.swallow = true
                  const dx = swipe?.id === m.id ? swipe.dx : 0
                  setSwipe(null)
                  if (dx <= -SWIPE_AT) bulk([m.id], { trash: true })
                  else if (dx >= SWIPE_AT) {
                    const a = rightAction(m)
                    bulk([m.id], a === tr('已处理') ? { done: true } : { read: a === tr('标为已读') })
                  }
                }
              }}
              onTouchCancel={() => {
                if (longPress.current.timer) clearTimeout(longPress.current.timer)
                setSwipe(null)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                // Touch screens: a long press selects (handled above), no floating menu.
                if (window.matchMedia?.('(pointer: coarse)').matches) return
                const ids = selected.has(m.id) ? Array.from(selected) : [m.id]
                if (!selected.has(m.id)) setSelected(new Set())
                const x = Math.min(e.clientX, window.innerWidth - 200)
                const y = Math.min(e.clientY, window.innerHeight - 260)
                setMenu({ x, y, ids })
              }}
            >
              <span
                className={`hm-pick${selected.has(m.id) ? ' on' : ''}`}
                role="checkbox"
                aria-checked={selected.has(m.id)}
                aria-label={tr('选择这封邮件')}
                onClick={(e) => {
                  e.stopPropagation()
                  toggleSelect(m.id, e.shiftKey)
                }}
              >
                <Avatar name={m.fromName} addr={m.fromAddr} />
                <span className="hm-pick-box">
                  <Glyph name="done" size={14} />
                </span>
              </span>
              <span className="hm-row-main">
                <span className="hm-row-top">
                  <span className="hm-row-from">{m.fromName || m.fromAddr}</span>
                  {box === ALL_BOXES && <span className="hm-row-box">{accountName(m.account)}</span>}
                  {m.starred && (
                    <span className="hm-row-star" aria-label={tr('已加星标')}>
                      <Glyph name="starred" size={12} />
                    </span>
                  )}
                  {m.repliedAt && (
                    <span className="hm-replied-mini" title={`${tr('已回复')} · ${tx(when(m.repliedAt))}`}>
                      <Glyph name="reply" size={11} /> {tr('已回复')}
                    </span>
                  )}
                  {!m.readAt && <span className="hm-row-dot" aria-label={tr('未读')} />}
                  <span className="hm-row-time">{when(m.receivedAt)}</span>
                </span>
                <span className="hm-row-subject">{m.subject || tr('（无标题）')}</span>
                <span className="hm-row-snippet">{m.summary || (m.snippet ? snippetText(m.snippet) : m.hasBody ? '' : tr('早期邮件，点开后加载正文'))}</span>
                {(() => {
                  const t = rowTag(m, view, label)
                  return t ? (
                    <span className="hm-row-tags">
                      <span className={`hm-tag${t.hot ? ' hot' : ''}`}>{t.text}</span>
                    </span>
                  ) : null
                })()}
              </span>
            </button>
            </div>
          ))}
          {cursor && (
            <button className="hm-more" onClick={() => load(true)} disabled={loading}>
              {loading ? tr('加载中…') : tr('加载更早的邮件')}
            </button>
          )}
        </div>
      </section>

      <ResizeHandle pane={list} label={tr('拖动调整列表宽度')} />

      <main className="hm-reader hm-panel" aria-label={tr('邮件内容')}>
        {!selectedId && (
          <div className="hm-empty hm-reader-empty">
            <Bee mood="idle" size={56} />
            {tr('选一封邮件来看')}
          </div>
        )}
        {selectedId && !detail && <div className="hm-empty">{tr('加载中…')}</div>}
        {detail && (
          <>
            <div className="hm-reader-bar">
              <button className="hm-icon-btn hm-phone-only" onClick={closeReader} aria-label={tr('返回列表')}>
                <Glyph name="back" />
              </button>
              <span className="hm-phone-only hm-reader-where">
                {listTitle}
                {selectedIndex >= 0 ? ` · ${selectedIndex + 1} / ${items.length}` : ''}
              </span>
              <div className="hm-actions">
                {detail.labels.includes('需要处理') ? (
                  <button className="hm-btn primary hm-done-btn" title={tr('回完了：从「要回的」里拿掉')} onClick={() => act({ done: true })}>
                    <Glyph name="done" size={14} /> {tr('回完了')}
                  </button>
                ) : detail.labels.includes('已处理') ? (
                  <button className="hm-btn ghost hm-done-btn" title={tr('放回「要回的」')} onClick={() => act({ done: false })}>
                    <Glyph name="done" size={14} /> {tr('回完了 · 撤销')}
                  </button>
                ) : null}
                {detail.folder !== 'sent' && (
                  <button className="hm-btn hm-wide" onClick={() => window.dispatchEvent(new Event('kero:reply'))}>
                    <Glyph name="reply" size={14} /> {tr('回复')}
                  </button>
                )}
                <button className="hm-btn hm-wide" title={tr('归档')} onClick={() => act({ archive: true })} disabled={detail.account.kind === 'cloudflare'}>
                  <Glyph name="archive" size={14} /> <span className="hm-btn-label">{tr('归档')}</span>
                </button>
                <button className="hm-icon-btn hm-trash" aria-label={tr('删除')} title={tr('删除')} onClick={() => act({ trash: true })}>
                  <Glyph name="trash" />
                </button>
              </div>
              <span style={{ flex: 1 }} />
              <button
                className={`hm-icon-btn${detail.starred ? ' on' : ''}`}
                aria-label={detail.starred ? tr('取消星标') : tr('加星标')}
                aria-pressed={detail.starred}
                title={detail.starred ? tr('取消星标') : tr('星标')}
                onClick={() => act({ starred: !detail.starred })}
              >
                <Glyph name="starred" />
              </button>
              <button className="hm-icon-btn" aria-label={tr('标为未读')} title={tr('标为未读')} onClick={() => act({ read: false })}>
                <Glyph name="unread" />
              </button>
              <span className="hm-keys">{tr('j / k 上下封 · e 归档 · r 回复')}</span>
            </div>

            <div className="hm-reader-body">
              <div className="hm-reader-head">
                <Avatar name={detail.fromName} addr={detail.fromAddr} size={44} />
                <div className="hm-reader-from">
                  {(() => {
                    const sent = (detail.drafts ?? []).filter((d) => d.status === 'sent' && d.sentAt).map((d) => d.sentAt as string).sort()
                    const at = sent[sent.length - 1] ?? detail.repliedAt ?? null
                    return at ? (
                      <span className="hm-replied-badge">
                        <Glyph name="done" size={13} /> {tr('已回复')} · {tx(when(at))}
                      </span>
                    ) : null
                  })()}
                  <h2>{detail.subject || tr('（无标题）')}</h2>
                  <div className="hm-sub">
                    <b>{detail.fromName || detail.fromAddr}</b>
                    {detail.fromName && <span className="hm-desk-only"> · {detail.fromAddr}</span>}
                    {' → '}
                    {detail.toAddrs.slice(0, 2).join(', ') || detail.account.address}
                    {' · '}
                    {new Date(detail.receivedAt).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
              </div>

              {detail.summary && (
                <section className="hm-bee-say" aria-label={tr('蜜柚的摘要')}>
                  <Bee size={30} />
                  <span className="hm-bubble">
                    <b>{tr('蜜柚读过了：')}</b>
                    {detail.summary}
                  </span>
                </section>
              )}
              {museOn && !partial && !detail.summary && detail.hasBody && (
                <section className="hm-bee-say quiet" aria-label={tr('蜜柚')}>
                  <Bee size={30} mood={museState === 'busy' ? 'working' : museState === 'failed' ? 'error' : 'idle'} />
                  <span className="hm-bubble">
                    {museState === 'off' ? tr('邮件 AI 还没接上。') : museState === 'failed' ? tr('这次没读成，等一下再试。') : museState === 'busy' ? tr('正在读…') : tr('这封我还没读。')}
                    {museState !== 'off' && museState !== 'busy' && (
                      <button className="hm-btn" onClick={runMuse}>
                        {tr('帮我读一下')}
                      </button>
                    )}
                  </span>
                </section>
              )}
              {partial ? (
                <div className="hm-skeleton" role="status" aria-label={tr('正在打开')}>
                  <span />
                  <span />
                  <span />
                </div>
              ) : detail.hasBody ? (
                detail.bodyHtml ? (
                  <>
                    <HtmlFrame html={detail.bodyHtml} images={images} />
                  </>
                ) : (
                  <>
                    {bodyState === 'upgrading' && <div className="hm-sub">{tr('正在加载原始排版…')}</div>}
                    {bodyState === 'norich' && (
                      <div className="hm-sub">{tr('原始排版没取到：NAS 可能在休息，或者 mail-sync 还是旧版本。先显示文字版。')}</div>
                    )}
                    <TextBody text={detail.bodyText ?? ''} />
                  </>
                )
              ) : bodyState === 'unavailable' ? (
                <div className="hm-empty">{tr('这封早期邮件的正文暂时取不到。NAS 上的同步服务可能在休息，开机后再点开就好。')}</div>
              ) : (
                <div className="hm-empty">{tr('正在从 {account} 取正文…', { account: accountName(detail.account) })}</div>
              )}

              {!partial && detail.attachments && detail.attachments.length > 0 && (
                <Attachments id={detail.id} items={detail.attachments} onPreview={setPreview} />
              )}

              {!partial && (
              <Reply
                detail={detail}
                aiOn={museOn}
                onDrafts={(drafts) => {
                  // A sent reply also takes it off 需要处理 (the server does the same).
                  const replied = drafts.some((d) => d.status === 'sent') && detail.labels.includes('需要处理')
                  const labels = replied ? [...detail.labels.filter((l) => l !== '需要处理'), '已处理'] : null
                  if (labels) updateItem(detail.id, { labels })
                  const sentAt = drafts.find((d) => d.status === 'sent')?.sentAt
                  if (sentAt) updateItem(detail.id, { repliedAt: sentAt })
                  setDetail((cur) => (cur && cur.id === detail.id ? { ...cur, drafts, ...(labels ? { labels } : {}) } : cur))
                }}
              />
              )}
            </div>
          </>
        )}
      </main>

      <OfficeNav unread={totalUnread} />
      </div>
      {manage && (
        <ManageSheet
          accounts={accounts}
          categories={categories}
          museOn={museOn}
          onNewCategory={() => setCatForm({ name: '', prompt: '', busy: false, note: null })}
          onEditCategory={(c) => setCatForm({ id: c.id, name: c.name, prompt: c.prompt, busy: false, note: null })}
          onClose={() => setManage(false)}
        />
      )}
      {preview && <PreviewModal preview={preview} onClose={() => setPreview(null)} />}
      {catForm && (
        <div className="hm-modal" role="dialog" aria-modal="true" aria-label={catForm.id ? tr('编辑分类') : tr('新分类')} onClick={() => !catForm.busy && setCatForm(null)}>
          <div className="hm-modal-card hm-cat-card" onClick={(e) => e.stopPropagation()}>
            <div className="hm-modal-head">
              <span className="hm-modal-title">{catForm.id ? tr('编辑分类') : tr('新分类')}</span>
              <button className="hm-icon-btn" onClick={() => setCatForm(null)} disabled={catForm.busy} aria-label={tr('关闭')}>
                <Glyph name="close" />
              </button>
            </div>
            <div className="hm-cat-form">
              <label>
                <span>{tr('名字')}</span>
                <input
                  value={catForm.name}
                  maxLength={20}
                  placeholder={tr('退款请求')}
                  onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                  disabled={catForm.busy}
                  autoFocus
                />
              </label>
              <label>
                <span>{tr('用一句话说哪些邮件算这一类')}</span>
                <textarea
                  value={catForm.prompt}
                  maxLength={300}
                  rows={3}
                  placeholder={tr('Kero Lock 用户要求退款、取消订阅或投诉扣费的邮件')}
                  onChange={(e) => setCatForm({ ...catForm, prompt: e.target.value })}
                  disabled={catForm.busy}
                />
              </label>
              <p className="hm-sub">
                {catForm.id
                  ? tr('只改名字：已经分进来的邮件跟着改名。改了这句话：蜜柚会按新的说法把最近 30 天重新分一遍，不再符合的会拿出去。')
                  : tr('AI 会先把最近 30 天的邮件过一遍，之后新邮件到了也会自动归进来。')}
              </p>
              {catForm.note && <p className="hm-sub">{catForm.note}</p>}
              <div className="hm-compose-actions">
                {catForm.id && (
                  <button
                    className="hm-btn danger"
                    disabled={catForm.busy}
                    onClick={() => {
                      const c = categories.find((x) => x.id === catForm.id)
                      if (c) removeCategory(c)
                    }}
                  >
                    {tr('删除分类')}
                  </button>
                )}
                <span style={{ flex: 1 }} />
                <button className="hm-btn ghost" onClick={() => setCatForm(null)} disabled={catForm.busy}>
                  {tr('取消')}
                </button>
                <button
                  className="hm-btn primary"
                  onClick={saveCategory}
                  disabled={catForm.busy || !catForm.name.trim() || catForm.prompt.trim().length < 4}
                >
                  {catForm.busy ? tr('处理中…') : catForm.id ? tr('保存') : tr('创建并归类')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {menu && (
        <div className="hm-menu" role="menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
          {menu.ids.length > 1 && <div className="hm-menu-head">{tr('{n} 封邮件', { n: menu.ids.length })}</div>}
          {(() => {
            const rows = items.filter((m) => menu.ids.includes(m.id))
            const allRead = rows.every((m) => m.readAt)
            const allStar = rows.every((m) => m.starred)
            const anyAction = rows.some((m) => m.labels.includes('需要处理'))
            const item = (label: string, patch: BulkPatch, danger = false) => (
              <button role="menuitem" className={danger ? 'danger' : ''} onClick={() => bulk(menu.ids, patch)}>
                {label}
              </button>
            )
            return (
              <>
                {menu.ids.length === 1 && (
                  <button
                    role="menuitem"
                    onClick={() => {
                      setMenu(null)
                      open(menu.ids[0])
                    }}
                  >
                    {tr('打开')}
                  </button>
                )}
                {item(allRead ? tr('标为未读') : tr('标为已读'), { read: !allRead })}
                {item(allStar ? tr('取消星标') : tr('加星标'), { starred: !allStar })}
                {anyAction && item(tr('已处理'), { done: true })}
                {item(tr('归档'), { archive: true })}
                <div className="hm-menu-sep" />
                {item(tr('删除'), { trash: true }, true)}
              </>
            )
          })()}
        </div>
      )}
    </div>
  )
}
