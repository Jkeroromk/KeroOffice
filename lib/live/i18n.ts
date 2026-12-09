// Kero Office's language switch (设置 → 语言): Chinese, the language the office is written in, or English.
//
// Text is written in Chinese in the code and wrapped in t('…'); English comes from EN (lib/live/en.ts), keyed by
// that Chinese text, so a missing translation just shows the Chinese. {name} in a string is filled from vars.
// The choice is kept in this browser (localStorage) and sent to /api/live as ?lang=en for the words it makes.
// The server always renders Chinese; the saved choice is applied right after the page loads (initLang).
import { useSyncExternalStore } from 'react'
import { EN } from './en'

export type Lang = 'zh' | 'en'
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'zh', label: '中文' },
  { id: 'en', label: 'English' },
]
const KEY = 'kero.lang'

let current: Lang = 'zh'
const listeners = new Set<() => void>()

export function getLang(): Lang {
  return current
}

export function setLang(lang: Lang, save = true) {
  if (lang !== 'zh' && lang !== 'en') return
  if (save) {
    try {
      localStorage.setItem(KEY, lang)
    } catch {}
  }
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN'
  if (lang === current) return
  current = lang
  listeners.forEach((f) => f())
}

/** The saved choice, or the browser's language the first time (Chinese browsers get Chinese, the rest English). */
export function initLang() {
  let saved: string | null = null
  try {
    saved = localStorage.getItem(KEY)
  } catch {}
  const guess: Lang = saved === 'en' || saved === 'zh' ? saved : /^zh\b/i.test(navigator.language || 'zh') ? 'zh' : 'en'
  setLang(guess, false)
}

const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => void listeners.delete(f)
}

/** Re-renders the component when the language changes; call it in every component that shows text. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, () => 'zh')
}

const fill = (s: string, vars?: Record<string, string | number>) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s

/** UI text: write the Chinese, get the current language. */
export function t(zh: string, vars?: Record<string, string | number>): string {
  return fill(current === 'en' ? EN[zh] ?? zh : zh, vars)
}

// What Claude Code's hooks and the office write into an animal's 动态 (stored in Chinese): the fixed phrases and
// "verb + name" lines (claude-plugin/hooks/kero-hooks.mjs describeTool). Names, titles and mail stay as written.
const LINE_RULES: [RegExp, string][] = [
  [/^跑 (.+)$/, 'Running $1'],
  [/^改 (.+)$/, 'Editing $1'],
  [/^写 (.+)$/, 'Writing $1'],
  [/^读 (.+)$/, 'Reading $1'],
  [/^看 (.+)$/, 'Reading $1'],
  [/^找 (.+)$/, 'Searching $1'],
  [/^用 (.+)$/, 'Using $1'],
  [/^查 (.+)$/, 'Looking up $1'],
  [/^交给 (.+)$/, 'Handed to $1'],
  [/^(.+) 开工$/, '$1 started'],
  [/^(.+) 做完了$/, '$1 finished'],
  [/^(.+) 失败（Exit code (\d+)）$/, '$1 failed (exit code $2)'],
  [/^(.+) 失败$/, '$1 failed'],
  [/^(.+)「(.+)」做完了，报给豆豆$/, '$1 “$2” is done, reported to Doudou'],
  [/^「(.+)」做完了，报给豆豆$/, '“$1” is done, reported to Doudou'],
  // times (lib/live/data.ts ago, lib/school/canvas.ts dueLabel)
  [/^(\d+) 分钟前$/, '$1 min ago'],
  [/^(\d+) 小时前$/, '$1 h ago'],
  [/^(\d+) 天前$/, '$1 d ago'],
  [/^今天 (\d\d:\d\d)$/, 'today $1'],
  [/^明天 (\d\d:\d\d)$/, 'tomorrow $1'],
  [/^昨天 (\d\d:\d\d)$/, 'yesterday $1'],
  [/^已交 · (.+)$/, 'Submitted · $1'],
  // the rooms' bubbles and lines (lib/live/data.ts)
  [/^等你：(.+)$/, 'Waiting on you: $1'],
  [/^正在：(.+)$/, 'Now: $1'],
  [/^刚做完：(.+)$/, 'Just finished: $1'],
  [/^收到转交：(.+)$/, 'Handed over: $1'],
  [/^Canvas 连不上：(.+)$/, 'Can’t reach Canvas: $1'],
  [/^(\d+) 个 24 小时内到期：(.+)$/, '$1 due within 24h: $2'],
  [/^有 (\d+) 个过期没交$/, '$1 overdue'],
  [/^下一个：(.+)，(.+)$/, 'Next: $1, $2'],
  [/^上次看 Canvas (.+) · 两周内 (\d+) 个没交$/, 'Checked Canvas $1 · $2 due in two weeks'],
  [/^(\d+) 个邮箱同步出错：(.+)$/, '$1 mailboxes failed to sync: $2'],
  [/^(\d+) 个邮箱同步出错了…$/, '$1 mailboxes failed to sync…'],
  [/^(\d+) 个邮箱 · 上次同步 (.+)$/, '$1 mailboxes · last sync $2'],
  [/^邮件同步正常，(.+)刚搬过一批$/, 'Mail sync OK, brought in a batch $1'],
  [/^(.+) 同步出错$/, '$1 failed to sync'],
  [/^今天的早报 (.+)出的$/, 'Today’s brief came out $1'],
  [/^回复草稿等你批准：(.+)$/, 'Reply draft waiting for approval: $1'],
  [/^有 (\d+) 封要你处理哦$/, '$1 emails need you'],
  [/^(\d+) 封未读，没有急事$/, '$1 unread, nothing urgent'],
  [/^上次整理 (.+) 封 · (.+)$/, 'Last sorted $1 emails · $2'],
  [/^(\d+) 份草稿等你批准$/, '$1 drafts waiting for approval'],
  [/^(.+) 有 (\d+) 封新邮件$/, '$2 new emails about $1'],
  [/^下一笔：(.+)，(.+?)(到期)?$/, 'Next: $1, $2'],
  [/^记着 (\d+) 笔，到期前 3 天提醒$/, 'Tracking $1 bills, reminded 3 days before'],
  [/^记着 (\d+) 个预约，前一天提醒$/, 'Tracking $1 appointments, reminded the day before'],
  [/^(\d+) 件事在等你$/, '$1 things waiting on you'],
]

/** A line of activity or a short status from the data: its English when it is one of the known phrases. */
export function tx(text: string | undefined | null): string {
  if (!text) return text ?? ''
  if (current !== 'en') return text
  if (EN[text]) return EN[text]
  for (const [re, en] of LINE_RULES) {
    const m = re.exec(text)
    if (m) return en.replace(/\$(\d)/g, (_, i) => tx(m[Number(i)]))
  }
  return text
}
