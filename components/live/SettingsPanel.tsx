'use client'

import { useCallback, useEffect, useState } from 'react'
import { ANIMAL_EMOJI, TEAMS, type TeamId } from '@/lib/live/teams'
import { LANGS, setLang, t, t as tr, tx, useLang } from '@/lib/live/i18n'

// 设置 → 连接 Claude: the one place to hook Claude up to the office, written for someone opening Kero Office for the
// first time. Two ways in, each a button and one copy:
//   ☁️ claude.ai 项目线程 (Claude Code in the cloud): an events key for the cloud environment's variables, plus the
//      one setup-script line and the host to allow (claude-plugin/cloud-setup.sh). One setup covers every project.
//   💻 电脑上的 Claude Code: one command that writes the key to ~/.kero/hooks.json and installs the plugin.
// Both use events keys (keroev_…, lib/live/engine-key.ts): they can only make the animals move, nothing else.
// The token exists only in this panel, right after it is made; the list below shows each connection and whether it
// has been heard from, and can disconnect it.

type Key = { id: string; name: string | null; hint: string; scope?: 'engine' | 'events' | 'home'; createdAt: string; lastUsedAt: string | null }
type Way = 'cloud' | 'pc'

const NAME: Record<Way, string> = { cloud: 'Claude 云端线程', pc: '电脑上的 Claude Code' }
const SETUP_LINE = 'curl -fsSL https://raw.githubusercontent.com/Jkeroromk/KeroOffice/main/claude-plugin/cloud-setup.sh | bash || true'
const CLAUDE_SETTINGS = 'https://claude.ai/code'

const ago = (iso: string | null) => {
  if (!iso) return null
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return tx(m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.round(m / 60)} 小时前` : `${Math.round(m / 1440)} 天前`)
}

/** Hides every key in `text` (keroev_… / kero_…) but its last 4 characters: what is copied is whole, what is shown is not. */
const mask = (text: string) => text.replace(/(kero(?:ev)?_)[A-Za-z0-9_-]{39}([A-Za-z0-9_-]{4})/g, '$1••••••••$2')

function Copy({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="st-copy">
      <span className="st-copy-label">{label}</span>
      <code>{mask(text)}</code>
      <button
        className="st-btn"
        onClick={async () => {
          await navigator.clipboard.writeText(text).catch(() => {})
          setDone(true)
          setTimeout(() => setDone(false), 2000)
        }}
      >
        {done ? t('已复制 ✓') : t('复制')}
      </button>
    </div>
  )
}

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const lang = useLang()
  const [keys, setKeys] = useState<Key[] | null>(null)
  const [fresh, setFresh] = useState<{ way: Way; token: string; id: string } | null>(null)
  const [open, setOpen] = useState<Way | null>(null)
  const [os, setOs] = useState<'win' | 'unix'>('win')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const host = origin.replace(/^https?:\/\//, '')

  // 项目归谁 (lib/live/projects.ts): which animal each claude.ai project's threads show up with
  const [projects, setProjects] = useState<{ map: Record<string, TeamId>; seen: string[]; heard?: Partial<Record<Way, string | null>> } | null>(null)
  const loadProjects = useCallback(async () => {
    const r = await fetch('/api/live/projects', { cache: 'no-store' })
    if (r.ok) setProjects(await r.json())
  }, [])
  useEffect(() => void loadProjects(), [loadProjects])
  async function assign(project: string, team: TeamId) {
    setProjects((p) => (p ? { ...p, map: { ...p.map, [project]: team } } : p))
    const r = await fetch('/api/live/projects', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, team }) })
    if (!r.ok) setErr(t('没存上，刷新再试一次'))
    await loadProjects()
  }
  async function unlist(project: string) {
    const r = await fetch('/api/live/projects', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project }) })
    if (!r.ok) setErr(t('没删掉，刷新再试一次'))
    await loadProjects()
  }
  const norm = (x: string) => x.toLowerCase().replace(/[\s_-]+/g, '')
  const projectRows = !projects
    ? []
    : [...projects.seen, ...Object.keys(projects.map)].filter((n, i, a) => a.findIndex((m) => norm(m) === norm(n)) === i)
  const teamOf = (name: string): TeamId => {
    const k = Object.keys(projects?.map ?? {}).find((m) => norm(m) === norm(name))
    return (k && projects?.map[k]) || 'dev'
  }
  const [newName, setNewName] = useState('')

  const load = useCallback(async () => {
    const r = await fetch('/api/engine-keys', { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return setErr(j.error ?? t('出错了（{code}）', { code: r.status }))
    setKeys(j.keys)
  }, [])

  useEffect(() => {
    void load()
    if (typeof navigator !== 'undefined' && !/Windows/i.test(navigator.userAgent)) setOs('unix')
    // while a fresh connection waits for its first word, look often so "已连上" shows up soon after
    const t = setInterval(() => void Promise.all([load(), loadProjects()]), fresh ? 5_000 : 30_000)
    return () => clearInterval(t)
  }, [load, loadProjects, fresh])

  const linked = (way: Way) => (keys ?? []).filter((k) => k.scope === 'events' && k.name === NAME[way])
  // the key made here for that way, or what the hooks themselves said (a key made elsewhere, e.g. an earlier install)
  const heard = (way: Way) => [...linked(way).map((k) => k.lastUsedAt), projects?.heard?.[way]].filter(Boolean).sort().pop() ?? null

  async function connect(way: Way) {
    setBusy(true)
    setErr('')
    try {
      const r = await fetch('/api/engine-keys', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: NAME[way], scope: 'events' }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) return setErr(j.error ?? t('出错了（{code}）', { code: r.status }))
      setFresh({ way, token: j.token, id: j.key.id })
      setOpen(way)
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function disconnect(k: Key) {
    if (!confirm(t('断开「{name}」？用这把钥匙的 Claude 之后就不会再让小动物动了。', { name: k.name ? t(k.name) : '…' + k.hint }))) return
    const r = await fetch(`/api/engine-keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' })
    if (!r.ok) setErr(t('没断开，刷新再试一次'))
    if (fresh?.id === k.id) setFresh(null)
    await load()
  }

  const json = fresh ? JSON.stringify({ url: origin, token: fresh.token }) : ''
  const pcCommand = !fresh
    ? ''
    : os === 'win'
      ? `$d="$HOME\\.kero"; mkdir $d -Force | Out-Null; [IO.File]::WriteAllText("$d\\hooks.json", '${json}'); claude plugin marketplace add Jkeroromk/KeroOffice; claude plugin install kero-office@kero-office`
      : `mkdir -p ~/.kero && printf '%s' '${json}' > ~/.kero/hooks.json && claude plugin marketplace add Jkeroromk/KeroOffice && claude plugin install kero-office@kero-office`

  const status = (way: Way) => {
    const h = heard(way)
    if (h) return <span className="st-on">{t('已连上 ✓ · {ago}有动静', { ago: ago(h) ?? '' })}</span>
    if (linked(way).length) return <span className="st-wait">{t('等第一次动静…')}</span>
    return <span className="st-off">{t('还没连')}</span>
  }

  return (
    <aside className="lv-panel lv-settings" aria-label={t('设置')}>
      <div className="lv-panel-head">
        <span className="lv-avatar">⚙️</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>{t('设置')}</h2>
          <p>{t('连接 Claude，小动物就跟着你的活动起来')}</p>
        </div>
        <button className="lv-x" onClick={onClose} aria-label={t('关闭')}>
          ✕
        </button>
      </div>

      {err && <p className="st-err">{err}</p>}

      <section>
        <h3>{lang === 'en' ? 'Language · 语言' : '语言 · Language'}</h3>
        <div className="st-tabs st-lang" role="radiogroup" aria-label="语言 / Language">
          {LANGS.map((l) => (
            <button key={l.id} role="radio" aria-checked={lang === l.id} className={lang === l.id ? 'on' : ''} onClick={() => setLang(l.id)} lang={l.id === 'en' ? 'en' : 'zh-CN'}>
              {l.label}
            </button>
          ))}
        </div>
        <p className="st-mute">{t('整个办公室都会换成这个语言，记在这台设备上。邮件、线程标题这类你自己的内容保持原样。')}</p>
      </section>

      <section>
        <h3>{t('连接 Claude')}</h3>
        <p className="st-note">{t('Claude 一开工，对应的小动物就坐下；读写文件、跑命令会写进它的动态；等你批准时房间亮「等你」。办公室不调模型，也不看你的对话内容。')}</p>

        <div className={`st-card${open === 'cloud' ? ' open' : ''}`}>
          <button className="st-card-head" onClick={() => setOpen(open === 'cloud' ? null : 'cloud')}>
            <span className="st-ico">☁️</span>
            <span className="tx">
              <b>{t('claude.ai 项目线程')}</b>
              <span>{t('在 claude.ai 里用 Claude Code（云端）')}</span>
            </span>
            {status('cloud')}
          </button>
          {open === 'cloud' && (
            <div className="st-steps">
              {fresh?.way !== 'cloud' ? (
                <>
                  <p>{t('一次设置，所有项目的线程都能接上。')}</p>
                  <button className="lv-cta" disabled={busy} onClick={() => void connect('cloud')}>
                    {busy ? t('生成中…') : t('生成连接')}
                  </button>
                </>
              ) : (
                <>
                  <p>
                    {t('打开')} <a href={CLAUDE_SETTINGS} target="_blank" rel="noreferrer">{t('claude.ai 的 Claude Code ↗')}</a>{t('，选环境旁边的齿轮，把下面三样依次粘进去，保存就好：')}
                  </p>
                  <Copy label={t('① 环境变量')} text={`KERO_URL=${origin}\nKERO_EVENTS_TOKEN=${fresh.token}`} />
                  <Copy label={t('② 网络 · 允许的网址')} text={host} />
                  <Copy label={t('③ 安装脚本')} text={SETUP_LINE} />
                  <p className="st-mute">{t('钥匙是你自己的，只能让你自己办公室里的小动物报动态，界面上只显示最后 4 位；不用了随时在下面断开。下一个新开的线程就会生效，这里会变成「已连上」。')}</p>
                </>
              )}
            </div>
          )}
        </div>

        <div className={`st-card${open === 'pc' ? ' open' : ''}`}>
          <button className="st-card-head" onClick={() => setOpen(open === 'pc' ? null : 'pc')}>
            <span className="st-ico">💻</span>
            <span className="tx">
              <b>{t('电脑上的 Claude Code')}</b>
              <span>{t('在终端里跑的 claude')}</span>
            </span>
            {status('pc')}
          </button>
          {open === 'pc' && (
            <div className="st-steps">
              {fresh?.way !== 'pc' ? (
                <>
                  <p>{t('生成一条命令，在电脑的终端里粘一次就装好。')}</p>
                  <button className="lv-cta" disabled={busy} onClick={() => void connect('pc')}>
                    {busy ? t('生成中…') : t('生成安装命令')}
                  </button>
                </>
              ) : (
                <>
                  <div className="st-tabs" role="tablist">
                    <button className={os === 'win' ? 'on' : ''} onClick={() => setOs('win')}>Windows</button>
                    <button className={os === 'unix' ? 'on' : ''} onClick={() => setOs('unix')}>Mac / Linux</button>
                  </div>
                  <Copy label={os === 'win' ? t('在 PowerShell 里粘贴') : t('在终端里粘贴')} text={pcCommand} />
                  <p className="st-mute">{t('装好后重开 Claude Code，让它做点事，这里就会变成「已连上」。命令里带着你自己的钥匙（界面上只显示最后 4 位），别发给别人。')}</p>
                </>
              )}
            </div>
          )}
        </div>
      </section>

      <section>
        <h3>{t('项目归谁')}</h3>
        <p className="st-note">{t('每个 claude.ai 项目的线程，在办公室里由哪只动物带着干。线程用自己的标题显示在那只动物的动态里。没列出来的项目默认归阿木。')}</p>
        <ul className="st-keys st-proj">
          {projectRows.map((name) => (
            <li key={name}>
              <span className="tx">
                <b>{name}</b>
                <span>{projects?.seen.some((n) => norm(n) === norm(name)) ? t('最近有线程') : t('还没有线程')}</span>
              </span>
              <select value={teamOf(name)} onChange={(e) => void assign(name, e.target.value as TeamId)} aria-label={t('{name} 归谁', { name })}>
                {TEAMS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {ANIMAL_EMOJI[t.animal]} {tr(t.char)} · {tr(t.name)}
                  </option>
                ))}
              </select>
              <button className="st-x" type="button" onClick={() => void unlist(name)} aria-label={t('把 {name} 从列表删掉', { name })} title={t('从列表删掉')}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <form
          className="st-add"
          onSubmit={(e) => {
            e.preventDefault()
            if (newName.trim()) void assign(newName.trim(), 'dev').then(() => setNewName(''))
          }}
        >
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t('加一个项目名，和 claude.ai 里的一样')} maxLength={40} />
          <button className="st-btn" type="submit">{t('加上')}</button>
        </form>
      </section>

      {!!keys?.length && (
        <section>
          <h3>{t('已连接')}</h3>
          <ul className="st-keys">
            {keys.map((k) => (
              <li key={k.id}>
                <span className="tx">
                  <b>{k.name ? t(k.name) : k.scope === 'engine' ? 'Kero Engine' : t('钥匙')}</b>
                  <span>
                    {k.scope === 'engine' ? t('引擎（能领任务）') : k.scope === 'home' ? t('只读课表') : t('只报动态')} · …{k.hint} · {ago(k.lastUsedAt) ? t('{ago}用过', { ago: ago(k.lastUsedAt)! }) : t('还没用过')}
                  </span>
                </span>
                <button className="st-btn" onClick={() => void disconnect(k)}>{t('断开')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  )
}
