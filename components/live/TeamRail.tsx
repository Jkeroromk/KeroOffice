'use client'

// 团队: who is who, without clicking every animal. A slim column on the left (desktop, folds to just the faces) or a
// strip of faces under the top bar (phone). Each row: the animal's face (its emote sheet, frame = mood), name, what it
// handles, and what it is doing right now (its live bubble). Rooms with nothing wired up yet say 还没上岗, greyed.
// Clicking a row flies the camera there and opens the room panel.
import { useState } from 'react'
import { ANIMAL_EMOJI, HAS_ART, TEAMS, type Animal, type LiveTeam, type TeamId } from '@/lib/live/teams'
import { t as tr, tx, useLang } from '@/lib/live/i18n'

// public/live/sprites/<animal>-emotes.webp: 6 square frames side by side, in this order
const FRAMES = ['working', 'waiting', 'done', 'idle', 'sleeping', 'error'] as const
type Frame = (typeof FRAMES)[number]

/** What each room handles, in a few words. */
export const HANDLES: Record<TeamId, string> = {
  mail: '邮件分拣 · 回复草稿',
  boss: '总管 · 每日早报',
  ops: '邮件同步 · 值班 · NAS',
  dev: 'Claude Code 任务',
  art: '角色 · 场景 · 图标',
  biz: '每日线索 · 接单',
  lock: 'Kero Lock app',
  school: 'Canvas 作业 · DDL',
  home: '家里设备 · 豆豆',
  money: '缴费 · 预约 · 车保养',
}

export const onDuty = (id: TeamId) => TEAMS.find((t) => t.id === id)!.agents.some((a) => a.live)

export function Face({ animal, frame, size = 40 }: { animal: Animal; frame: Frame; size?: number }) {
  // no emote sheet yet (the animals added in task 029): its emoji, dimmed while it sleeps
  if (!HAS_ART.has(animal))
    return (
      <span
        className={`lv-face lv-face-emoji${frame === 'sleeping' ? ' zz' : ''}`}
        aria-hidden="true"
        style={{ width: size, height: size, fontSize: Math.round(size * 0.72), lineHeight: `${size}px` }}
      >
        {ANIMAL_EMOJI[animal]}
      </span>
    )
  const i = FRAMES.indexOf(frame)
  return (
    <span
      className="lv-face"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        backgroundImage: `url(/live/sprites/${animal}-emotes.webp)`,
        backgroundSize: `${FRAMES.length * 100}% 100%`,
        backgroundPosition: `${(i / (FRAMES.length - 1)) * 100}% 0`,
      }}
    />
  )
}

export function TeamRail({
  live,
  busy,
  selected,
  onPick,
}: {
  live: Map<TeamId, LiveTeam>
  busy: Partial<Record<TeamId, boolean>>
  selected: TeamId | null
  onPick: (id: TeamId) => void
}) {
  useLang()
  // folded = only the faces (desktop). Folded by default; pointing at it (or tabbing into it) opens it, moving
  // away folds it again (Jason 12-09: hover, not a button)
  const [folded, setFolded] = useState(true)

  return (
    <nav
      className={`lv-rail${folded ? ' folded' : ''}`}
      aria-label={tr('团队')}
      data-tour="rail"
      onMouseEnter={() => setFolded(false)}
      onMouseLeave={() => setFolded(true)}
      onFocus={() => setFolded(false)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFolded(true)}
    >
      <div className="lv-rail-head">
        <b>{tr('团队')}</b>
      </div>
      <ul>
        {TEAMS.map((t) => {
          const l = live.get(t.id)
          const duty = onDuty(t.id)
          const alert = !!l && (l.pending.length > 0 || l.state === 'alert')
          const frame: Frame = busy[t.id] || l?.state === 'working' ? 'working' : alert ? 'waiting' : !duty || l?.state === 'sleeping' || l?.state === 'planned' ? 'sleeping' : 'idle'
          const line = busy[t.id] ? tr('收到！正在办…') : !duty ? tr('还没上岗') : tx(l?.bubble) || '…'
          return (
            <li key={t.id}>
              <button
                className={`lv-rail-row${selected === t.id ? ' on' : ''}${duty ? '' : ' off'}`}
                style={{ ['--accent' as string]: t.colors.accent }}
                onClick={() => onPick(t.id)}
                data-tour={`rail-${t.id}`}
                title={`${tr(t.char)} · ${tr(t.name)}：${line}`}
              >
                <span className="lv-rail-face">
                  <Face animal={t.animal} frame={frame} />
                  {alert && <i className="lv-rail-bang">!</i>}
                </span>
                <span className="lv-rail-text">
                  <span className="lv-rail-name">
                    <b>{tr(t.char)}</b> <span>{tr(t.name)}</span>
                  </span>
                  <span className="lv-rail-does">{tr(HANDLES[t.id])}</span>
                  <span className="lv-rail-now">{line}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
