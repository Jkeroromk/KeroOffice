import { PROJMAP_ACTION } from '@/lib/live/projects'
import { db } from '@/lib/db'
import { isOwner } from '@/lib/mail/owner'
import { mine as scoped } from '@/lib/live/scope'
import { TASK_ACTION, listTasks } from '@/lib/live/tasks'
import { ACTIVITY_ACTION, feedOf, isWorking, recentActivity, waitingOn } from '@/lib/live/activity'
import { engineOnline } from '@/lib/live/engine'
import { BRIEF_ACTION, DDL_ACTION, todaysBrief } from '@/lib/brief'
import { KIND_NAME, canvasConfigured, canvasDue, dueLabel, dueViews, leftLabel, type Due } from '@/lib/school/canvas'
import { TEAMS, TEAM_LABELS, type LiveData, type LiveItem, type LiveNote, type LiveTeam, type TeamId, type Weather } from '@/lib/live/teams'
import { daysLeft, isUrgent, leftText, localDay, noteSub, notes, type Note } from '@/lib/money/notebook'

// Everything Kero Office draws: per room a speech bubble, stats, agent states,
// things waiting on Jason ("!") and recent actions. Served to the signed-in
// owner by /api/live and, trimmed, to the Stream Deck by /api/live/deck.
// Only some agents run today; the rest show as planned, with their room's
// numbers taken from Muse's mail labels.

/**
 * Rows Kero-Bridge left behind (removed 2026-12-07): the home runner's status, Jason's replies and the pause switch.
 * Nothing writes them any more; kept out of the mail room's 最近 list in case old ones are still in the database.
 */
const RETIRED_ACTIONS = ['bridge', 'runner', 'bridge_msg', 'bridge_cmd']

/** 最近: the room panel shows the first 3; the rest are for its 全部记录 page (Jason 12-09: the small window was too busy). */
const RECENT_MAX = 30

const ago = (d: Date) => {
  const m = Math.round((Date.now() - d.getTime()) / 60_000)
  return m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.round(m / 60)} 小时前` : `${Math.round(m / 1440)} 天前`
}

export async function buildLive(userId: string): Promise<LiveData> {
  const mine = { account: { userId } }
  // Canvas and the brief are set up on this server for its owner only.
  // Everyone else sees their own mail, tasks, activity and engine, and nothing of the owner's.
  const owner = isOwner(userId)
  const inbox = { ...mine, folder: 'inbox', trashedAt: null }
  const now = Date.now()

  const [accounts, unread, needs, drafts, actions, labelled, tasks, canvas, brief, events, engine, book] = await Promise.all([
    db.mailAccount.findMany({ where: { userId }, select: { address: true, lastError: true, lastSyncedAt: true } }),
    db.mailMessage.count({ where: { ...inbox, readAt: null } }),
    db.mailMessage.findMany({
      where: { ...inbox, labels: { has: '需要处理' }, NOT: { labels: { has: '已处理' } } },
      orderBy: { receivedAt: 'desc' },
      take: 20,
      select: { id: true, subject: true, fromName: true, fromAddr: true, summary: true, labels: true, receivedAt: true },
    }),
    db.mailDraft.findMany({
      where: { author: 'muse', status: 'draft', message: mine },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, createdAt: true, message: { select: { id: true, subject: true, fromName: true, fromAddr: true } } },
    }),
    db.agentAction.findMany({ where: { ...scoped(userId), action: { notIn: [TASK_ACTION, BRIEF_ACTION, DDL_ACTION, ACTIVITY_ACTION, PROJMAP_ACTION, ...RETIRED_ACTIONS] } }, orderBy: { createdAt: 'desc' }, take: 40 }),
    // Unread inbox mail per Muse label, last 14 days, for the other rooms.
    db.mailMessage.findMany({
      where: { ...inbox, readAt: null, receivedAt: { gte: new Date(now - 14 * 86_400_000) } },
      select: { id: true, subject: true, fromName: true, fromAddr: true, summary: true, labels: true, receivedAt: true },
      orderBy: { receivedAt: 'desc' },
      take: 300,
    }),
    listTasks(userId, undefined, 60),
    owner && canvasConfigured() ? canvasDue() : null,
    owner ? todaysBrief(now) : null,
    recentActivity(userId).catch(() => []),
    engineOnline(userId).catch(() => false),
    // 栗子's notebook: two weeks back (unpaid bills) to 45 days ahead
    notes(userId, localDay(now - 14 * 86_400_000), localDay(now + 45 * 86_400_000), now).catch(() => [] as Note[]),
  ])

  const lastMuse = actions.find((a) => a.agent === 'muse' && a.action === 'label')
  // Labelling takes seconds; activity.ts keeps 蜜柚 at the desk for a few minutes after a real batch.
  const museWorking = isWorking('mail', events, now)
  const mailItem = (m: { id: string; subject: string; fromName: string | null; fromAddr: string; summary: string | null; receivedAt: Date }): LiveItem => ({
    title: m.summary || m.subject || '(无标题)',
    sub: m.fromName || m.fromAddr,
    href: `/mail?m=${m.id}`,
    at: ago(m.receivedAt),
  })

  const syncErrors = accounts.filter((a) => a.lastError)
  const lastSync = accounts.reduce<Date | null>((m, a) => (a.lastSyncedAt && (!m || a.lastSyncedAt > m) ? a.lastSyncedAt : m), null)

  // The last word on "is it working": only real work counts (a task Jason handed over that is running, or an event
  // in lib/live/activity.ts). A room that merely has something on its plate (homework due) sits idle instead of
  // pretending to type. "alert" (something waits
  // on Jason) is left alone: that one is true.
  // A claude.ai thread in this room that said "waiting for you" turns the room to 等你, like any other alert.
  function withActivity(team: LiveTeam): LiveTeam {
    const out = withEvents(team)
    const wait = waitingOn(team.id, events, now)
    if (!wait) return out
    return { ...out, state: 'alert', bubble: `等你：${wait.thread || wait.text}`.slice(0, 40) }
  }

  function withEvents(team: LiveTeam): LiveTeam {
    const fromEvents = isWorking(team.id, events, now)
    const real = fromEvents || !!team.active
    const feed = feedOf(team.id, events, now)
    const last = feed[0]
    if (!real) {
      return {
        ...team,
        feed,
        state: team.state === 'working' ? 'idle' : team.state,
        agents: team.agents.map((a) => (a.state === 'working' ? { ...a, state: 'idle' as const } : a)),
      }
    }
    const bubble = fromEvents && !team.active && last && (last.kind === 'start' || last.kind === 'handoff') ? (last.kind === 'handoff' && last.from ? `收到转交：${last.text}` : `正在：${last.text === '开工' && last.thread ? last.thread : last.text}`).slice(0, 40) : fromEvents && !team.active && last?.kind === 'done' ? `刚做完：${last.text}`.slice(0, 40) : team.bubble
    return { ...team, feed, active: true, bubble, state: team.state === 'alert' ? 'alert' : 'working' }
  }

  // A task Jason just handed over: the animal sits down and works on it.
  function withTasks(team: LiveTeam): LiveTeam {
    const mine = tasks.filter((k) => k.team === team.id)
    const busy = mine.some((k) => k.status === 'working')
    const open = mine.filter((k) => k.status === 'working' || k.status === 'waiting').length
    return {
      ...team,
      openTasks: open,
      ...(busy ? { active: true, bubble: '正在办你交代的事…', state: team.state === 'alert' ? 'alert' : 'working' } : {}),
    }
  }

  // 墨白 with Canvas connected: deadlines first, school mail after.
  function schoolRoom(t: (typeof TEAMS)[number], mail: LiveItem[], mailUrgent: LiveItem[]): LiveTeam {
    const agents = (line: string, state: 'working' | 'idle') =>
      t.agents.map((a) => (a.id === 'ddl' ? { id: a.id, name: a.name, state, line } : { id: a.id, name: a.name, state: a.live ? ('idle' as const) : ('planned' as const), line: a.does }))
    if (!canvas || !canvas.ok) {
      const why = canvas && !canvas.ok ? canvas.error : ''
      return {
        id: t.id,
        bubble: `Canvas 连不上：${why}`,
        state: 'alert',
        stats: [],
        agents: agents(why, 'idle'),
        pending: [{ title: `Canvas 连不上：${why}`, at: '刚刚' }, ...mailUrgent.slice(0, 4)],
        recent: mail.slice(0, RECENT_MAX),
      }
    }
    const v = dueViews(canvas.items, now)
    const item = (d: Due): LiveItem => ({
      title: d.title,
      sub: [d.course, KIND_NAME[d.kind]].filter(Boolean).join(' · '),
      href: d.url ?? undefined,
      at: `${dueLabel(d.dueAt, now)}（${leftLabel(d.dueAt, now)}）`,
    })
    const hot = [...v.urgent, ...v.overdue]
    const next = v.urgent[0] ?? v.week[0]
    return {
      id: t.id,
      bubble: v.urgent.length
        ? `${v.urgent.length} 个 24 小时内到期：${v.urgent[0].title.slice(0, 18)}`
        : v.overdue.length
          ? `有 ${v.overdue.length} 个过期没交`
          : next
            ? `下一个：${next.title.slice(0, 16)}，${dueLabel(next.dueAt, now)}`
            : '这两周没有要交的，放心～',
      state: hot.length || mailUrgent.length ? 'alert' : v.week.length ? 'working' : 'idle',
      stats: [
        { label: '24 小时内', value: v.urgent.length },
        { label: '这周到期', value: v.urgent.length + v.week.length },
        { label: '过期没交', value: v.overdue.length },
      ],
      agents: agents(`上次看 Canvas ${ago(new Date(canvas.fetchedAt))} · 两周内 ${v.urgent.length + v.week.length + v.later.length} 个没交`, 'working'),
      pending: [...hot.map(item), ...mailUrgent].slice(0, 6),
      recent: [...v.week.map(item), ...v.later.map(item), ...v.done.map((d) => ({ ...item(d), at: `已交 · ${dueLabel(d.dueAt, now)}` })), ...mail].slice(0, RECENT_MAX),
    }
  }

  const plain = (t: (typeof TEAMS)[number], line: (id: string) => string | null, working: (id: string) => boolean = () => false) =>
    t.agents.map((a) => ({
      id: a.id,
      name: a.name,
      state: !a.live ? ('planned' as const) : working(a.id) ? ('working' as const) : ('idle' as const),
      line: line(a.id) ?? a.does,
    }))

  // 球球: the plumbing behind the inbox (mail-sync on the NAS, the Cloudflare watchman) and later the NAS itself.
  function opsRoom(t: (typeof TEAMS)[number]): LiveTeam {
    const syncLine = syncErrors.length
      ? `${syncErrors.length} 个邮箱同步出错：${syncErrors.map((a) => a.address).join('、')}`.slice(0, 120)
      : lastSync
        ? `${accounts.length} 个邮箱 · 上次同步 ${ago(lastSync)}`
        : null
    return {
      id: t.id,
      bubble: syncErrors.length ? `${syncErrors.length} 个邮箱同步出错了…` : lastSync ? `邮件同步正常，${ago(lastSync)}刚搬过一批` : '等邮件同步第一次报到～',
      state: syncErrors.length ? 'alert' : 'idle',
      stats: [
        { label: '邮箱', value: accounts.length },
        { label: '同步出错', value: syncErrors.length },
      ],
      agents: plain(t, (id) => (id === 'sync' ? syncLine : null)),
      pending: syncErrors.map((a) => ({ title: `${a.address} 同步出错`, sub: (a.lastError ?? '').slice(0, 120), href: '/mail' })),
      recent: [],
    }
  }

  // 小橘: the manager. Hosts the meeting room and writes the morning brief; nothing on its plate is for Jason here.
  function bossRoom(t: (typeof TEAMS)[number]): LiveTeam {
    return {
      id: t.id,
      bubble: brief ? '今天的早报出了，会议室见～' : '早报还没出，等我一下～',
      state: 'idle',
      stats: [],
      agents: plain(t, (id) =>
        id === 'brief' ? (brief ? `今天的早报 ${ago(new Date(brief.at))}出的` : '今天的还没出（早上 7 点后，NAS 醒着才会出）') : null,
      ),
      pending: [],
      recent: [],
    }
  }

  // 波波: finds the day's leads and writes them into leads/; the office shows only who it is.
  function bizRoom(t: (typeof TEAMS)[number]): LiveTeam {
    return {
      id: t.id,
      bubble: '每天的线索写在 leads/ 里～',
      state: 'idle',
      stats: [],
      agents: plain(t, () => null),
      pending: [],
      recent: [],
    }
  }

  // 团子: the art director works in Claude sessions, so the office only knows it is there.
  function artRoom(t: (typeof TEAMS)[number]): LiveTeam {
    return {
      id: t.id,
      bubble: '画画的活在 Claude 对话里做～',
      state: 'idle',
      stats: [],
      agents: plain(t, () => null),
      pending: [],
      recent: [],
    }
  }

  function roomOf(t: (typeof TEAMS)[number]): LiveTeam {
    if (t.id === 'mail') {
      const pending: LiveItem[] = [
        ...drafts.map((d) => ({
          title: `回复草稿等你批准：${d.message.subject || '(无标题)'}`,
          sub: d.message.fromName || d.message.fromAddr,
          href: `/mail?m=${d.message.id}`,
          at: ago(d.createdAt),
        })),
        ...needs.slice(0, 5).map(mailItem),
      ]
      const recent: LiveItem[] = actions.slice(0, RECENT_MAX).map((a) => ({
        title: actionText(a.agent, a.action, a.detail),
        at: ago(a.createdAt),
      }))
      const bubble = museWorking
          ? '正在整理新邮件…'
          : needs.length
            ? `有 ${needs.length} 封要你处理哦`
            : unread
              ? `${unread} 封未读，没有急事`
              : '收件箱清清爽爽 ✿'
      return {
        id: t.id,
        bubble,
        state: drafts.length ? 'alert' : museWorking ? 'working' : 'idle',
        stats: [
          { label: '未读', value: unread },
          { label: '要处理', value: needs.length },
          { label: '草稿待批', value: drafts.length },
        ],
        agents: t.agents.map((a) => ({
          id: a.id,
          name: a.name,
          state: !a.live ? 'planned' : a.id === 'muse-label' && museWorking ? 'working' : 'idle',
          line:
            a.id === 'muse-label' && lastMuse
              ? `上次整理 ${(lastMuse.detail ?? '').replace(/\D+/g, '') || '一批'} 封 · ${ago(lastMuse.createdAt)}`
              : a.id === 'muse-draft'
                ? drafts.length
                  ? `${drafts.length} 份草稿等你批准`
                  : '没有待批的草稿'
                : a.does,
        })),
        pending,
        recent,
      }
    }

    if (t.id === 'ops') return opsRoom(t)
    if (t.id === 'boss') return bossRoom(t)
    if (t.id === 'biz') return bizRoom(t)
    if (t.id === 'art') return artRoom(t)

    const labels = TEAM_LABELS[t.id as TeamId] ?? []
    const hits = labelled.filter((m) => m.labels.some((l) => labels.includes(l)))
    const urgent = hits.filter((m) => m.labels.includes('需要处理'))
    if (t.id === 'school' && canvas) return schoolRoom(t, hits.map(mailItem), urgent.map(mailItem))
    if (t.id === 'money') return moneyRoom(t, hits.map(mailItem))
    return {
      id: t.id,
      bubble: labels.length
        ? hits.length
          ? `${labels.join(' / ')} 有 ${hits.length} 封新邮件`
          : '这边没什么新消息～'
        : '等接上 Home Assistant 就能上班啦',
      state: urgent.length ? 'alert' : 'sleeping',
      stats: labels.length ? [{ label: '相关未读', value: hits.length }, { label: '要处理', value: urgent.length }] : [],
      agents: t.agents.map((a) => ({ id: a.id, name: a.name, state: a.live ? 'idle' : 'planned', line: a.does })),
      pending: urgent.slice(0, 5).map(mailItem),
      recent: hits.slice(0, RECENT_MAX).map(mailItem),
    }
  }

  // 栗子: bills and appointments 蜜柚 handed over (lib/money/notebook.ts). Calm: only an unpaid bill due within 3
  // days is 等你处理; everything else coming up sits in the notebook, soonest first, and finished things drop out.
  function moneyRoom(t: (typeof TEAMS)[number], mail: LiveItem[]): LiveTeam {
    const open = book.filter((n) => !n.done)
    const urgent = open.filter((n) => isUrgent(n, now))
    const later = open.filter((n) => !isUrgent(n, now) && daysLeft(n.date, now) >= 0)
    const item = (n: Note): LiveItem => ({ title: n.what, sub: noteSub(n, now), href: `/mail?m=${n.mailId}` })
    const note = (n: Note): LiveNote => ({ mailId: n.mailId, kind: n.kind, title: n.what, sub: noteSub(n, now), href: `/mail?m=${n.mailId}` })
    const pays = open.filter((n) => n.kind === 'pay' && daysLeft(n.date, now) >= 0 && daysLeft(n.date, now) <= 30)
    const appts = open.filter((n) => n.kind === 'appt' && daysLeft(n.date, now) <= 30)
    const next = [...urgent, ...later][0]
    const when = (n: Note) => (n.kind === 'appt' && n.time ? `${leftText(daysLeft(n.date, now))} ${n.time}` : leftText(daysLeft(n.date, now)))
    const bubble = next
      ? next.kind === 'pay'
        ? `下一笔：${next.what}，${when(next)}${daysLeft(next.date, now) < 0 ? '' : '到期'}`
        : `${when(next)}：${next.what}`
      : '最近没有要交的钱，也没有预约～'
    const live = (id: string, line: string) => ({ id, name: t.agents.find((a) => a.id === id)!.name, state: 'idle' as const, line })
    return {
      id: t.id,
      bubble: bubble.slice(0, 40),
      state: urgent.length ? 'alert' : 'sleeping',
      stats: [
        { label: '30 天内要交', value: pays.length },
        { label: '预约', value: appts.length },
      ],
      agents: t.agents.map((a) =>
        a.id === 'bills'
          ? live('bills', pays.length ? `记着 ${pays.length} 笔，到期前 3 天提醒` : a.does)
          : a.id === 'appt'
            ? live('appt', appts.length ? `记着 ${appts.length} 个预约，前一天提醒` : a.does)
            : { id: a.id, name: a.name, state: a.live ? ('idle' as const) : ('planned' as const), line: a.does },
      ),
      pending: urgent.map(item),
      recent: mail.slice(0, RECENT_MAX),
      notebook: later.slice(0, 8).map(note),
    }
  }

  // Built last: the room builders above read consts (plain, ...) that are only initialized once declared.
  const teams: LiveTeam[] = TEAMS.map((t): LiveTeam => withActivity(withTasks(roomOf(t))))

  // Weather is Kero Office's health: storm = sync broken, rain = a lot waiting on Jason.
  let weather: Weather = 'sunny'
  let weatherWhy = '一切正常'
  if (syncErrors.length) {
    weather = 'storm'
    weatherWhy = `${syncErrors.map((a) => a.address).join('、')} 同步出错`
  } else if (needs.length + drafts.length >= 25) {
    weather = 'rain'
    weatherWhy = `${needs.length + drafts.length} 件事在等你`
  } else if (needs.length + drafts.length >= 5) {
    weather = 'cloudy'
    weatherWhy = `${needs.length + drafts.length} 件事在等你`
  }

  return { at: new Date().toISOString(), weather, weatherWhy, teams, engine, ...(brief ? { brief: { push: brief.push, text: brief.text, at: brief.at } } : {}) }
}

function actionText(agent: string, action: string, detail: string | null): string {
  const who = agent === 'muse' ? '分拣员' : agent === 'brief' ? '早报' : agent === 'school' ? '墨白' : agent === 'jason' ? '你' : agent
  const what: Record<string, string> = {
    label: '整理了',
    draft: '起草了回复',
    push: '推送了',
    unsubscribe: '退订了',
    send: '发送了',
  }
  return `${who} ${what[action] ?? action}${detail ? ` ${detail}` : ''}`.slice(0, 120)
}
