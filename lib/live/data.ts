import { db } from '@/lib/db'
import { isOwner } from '@/lib/mail/owner'
import { mine as scoped } from '@/lib/live/scope'
import { getSnapshot, type BridgeSnapshot } from '@/lib/live/bridge'
import { RUNNER_ACTION, getRunner, runnerLine, type RunnerStatus } from '@/lib/live/runner'
import { TASK_ACTION, listTasks } from '@/lib/live/tasks'
import { ACTIVITY_ACTION, feedOf, isWorking, recentActivity } from '@/lib/live/activity'
import { engineOnline } from '@/lib/live/engine'
import { BRIEF_ACTION, DDL_ACTION, todaysBrief } from '@/lib/brief'
import { KIND_NAME, SCHOOL_TZ, canvasConfigured, canvasDue, dueLabel, dueViews, leftLabel, type Due } from '@/lib/school/canvas'
import { TEAMS, TEAM_LABELS, type LiveData, type LiveItem, type LiveTeam, type TeamId, type Weather } from '@/lib/live/teams'

// Everything Kero Office draws: per room a speech bubble, stats, agent states,
// things waiting on Jason ("!") and recent actions. Served to the signed-in
// owner by /api/live and, trimmed, to the Stream Deck by /api/live/deck.
// Only some agents run today; the rest show as planned, with their room's
// numbers taken from Muse's mail labels.

const ago = (d: Date) => {
  const m = Math.round((Date.now() - d.getTime()) / 60_000)
  return m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.round(m / 60)} 小时前` : `${Math.round(m / 1440)} 天前`
}

export async function buildLive(userId: string): Promise<LiveData & { runner: RunnerStatus | null }> {
  const mine = { account: { userId } }
  // Canvas, the brief, the home runner and Kero-Bridge are set up on this server for its owner only.
  // Everyone else sees their own mail, tasks, activity and engine, and nothing of the owner's.
  const owner = isOwner(userId)
  const inbox = { ...mine, folder: 'inbox', trashedAt: null }
  const now = Date.now()

  const [accounts, unread, needs, drafts, actions, labelled, tasks, canvas, brief, runner, bridge, events, engine] = await Promise.all([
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
    db.agentAction.findMany({ where: { ...scoped(userId), action: { notIn: [TASK_ACTION, BRIEF_ACTION, DDL_ACTION, RUNNER_ACTION, ACTIVITY_ACTION] } }, orderBy: { createdAt: 'desc' }, take: 40 }),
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
    owner ? getRunner() : null,
    owner ? getSnapshot().catch(() => null) : null,
    recentActivity(userId).catch(() => []),
    engineOnline(userId).catch(() => false),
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

  // The last word on "is it working": only real work counts (the home runner on a task, a task Jason handed over
  // that is running, or an event in lib/live/activity.ts). A room that merely has something on its plate (homework
  // due, today's leads, tasks asking the manager) sits idle instead of pretending to type. "alert" (something waits
  // on Jason) is left alone: that one is true.
  function withActivity(team: LiveTeam): LiveTeam {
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
    const bubble = fromEvents && !team.active && last && (last.kind === 'start' || last.kind === 'handoff') ? (last.kind === 'handoff' && last.from ? `收到转交：${last.text}` : `正在：${last.text}`).slice(0, 40) : fromEvents && !team.active && last?.kind === 'done' ? `刚做完：${last.text}`.slice(0, 40) : team.bubble
    return { ...team, feed, active: true, bubble, state: team.state === 'alert' ? 'alert' : 'working' }
  }

  // 阿木's room: the Kero-Bridge runner on Jason's PC (家里的 Claude Code), as the desktop orb shows it.
  function withRunner(team: LiveTeam): LiveTeam {
    if (!runner) return team
    const line = runnerLine(runner)
    const agents = team.agents.map((a) =>
      a.id === 'home-claude'
        ? { ...a, state: runner.state === 'running' ? ('working' as const) : runner.state === 'offline' ? ('sleeping' as const) : ('idle' as const), line }
        : a,
    )
    const href = runner.links.issue ?? runner.links.report
    const task = runner.task ? `任务 ${runner.task.id}：${runner.task.title}` : ''
    if (runner.state === 'needs_you' || runner.state === 'blocked') {
      return {
        ...team,
        agents,
        bubble: runner.state === 'blocked' ? `${task || '任务'} 卡住了` : `${task || '任务'} 在等你回复`,
        state: 'alert',
        pending: [{ title: line, sub: task || undefined, href, at: ago(new Date(runner.received)) }, ...team.pending],
      }
    }
    if (runner.state === 'running') {
      return { ...team, agents, active: true, bubble: line.slice(0, 40), state: team.state === 'alert' ? 'alert' : 'working', recent: [{ title: line, sub: task || undefined, href, at: ago(new Date(runner.received)) }, ...team.recent] }
    }
    return { ...team, agents }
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
        recent: mail.slice(0, 6),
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
      recent: [...v.week.map(item), ...v.later.map(item), ...v.done.map((d) => ({ ...item(d), at: `已交 · ${dueLabel(d.dueAt, now)}` })), ...mail].slice(0, 10),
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

  // 小橘: the manager. What it has on its plate is what the runner sent up (needs_manager / blocked); nothing here is
  // for Jason, so it never shows a "!" (the manager pushes him itself when something needs him).
  function bossRoom(t: (typeof TEAMS)[number], b: BridgeSnapshot | null): LiveTeam {
    const mine = (b?.tasks ?? []).filter((k) => k.status === 'needs_manager' || k.status === 'blocked')
    const asking = mine.filter((k) => k.status === 'needs_manager').length
    const stuck = mine.length - asking
    const digest = b?.digest ? new Date(b.digest) : null
    const digestOk = !!digest && !Number.isNaN(digest.getTime())
    const item = (k: BridgeSnapshot['tasks'][number]): LiveItem => ({
      title: `[${k.id}] ${k.title}`,
      sub: `${k.status === 'blocked' ? '卡住了' : '问总管'} · ${k.lead}`.slice(0, 160),
      href: `/live?bridge=${k.id}`,
      at: k.updated,
    })
    const top = mine[0]
    return {
      id: t.id,
      bubble: top ? `${mine.length} 件在我手上：[${top.id}] ${top.title}`.slice(0, 40) : b ? '任务板一切正常，巡查中～' : '还没收到任务板的消息',
      state: mine.length ? 'working' : 'idle',
      stats: [
        { label: '问总管', value: asking },
        { label: '卡住', value: stuck },
      ],
      agents: plain(
        t,
        (id) =>
          id === 'manager'
            ? mine.length
              ? `${asking} 件 needs_manager · ${stuck} 件 blocked${digestOk ? ` · 上次 digest ${ago(digest!)}` : ''}`
              : digestOk
                ? `上次 digest ${ago(digest!)}`
                : null
            : id === 'brief'
              ? brief
                ? `今天的早报 ${ago(new Date(brief.at))}出的`
                : '今天的还没出（早上 7 点后，NAS 醒着才会出）'
              : null,
        (id) => id === 'manager' && mine.length > 0,
      ),
      pending: [],
      recent: mine.slice(0, 8).map(item),
    }
  }

  // 波波: today's leads from Kero-Bridge leads/ (the snapshot carries them).
  function bizRoom(t: (typeof TEAMS)[number], b: BridgeSnapshot | null): LiveTeam {
    const leads = b?.leads
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: SCHOOL_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
    const fresh = !!leads && leads.date === today
    const top = leads?.picks[0]?.replace(/\*\*/g, '')
    const line = leads ? `${fresh ? '今天' : leads.date} ${leads.rows.length} 条线索${top ? ` · 首选：${top}` : ''}` : null
    return {
      id: t.id,
      bubble: leads ? `${fresh ? '今天' : leads.date} 找到 ${leads.rows.length} 条线索${top ? `，首选 ${top}` : ''}`.slice(0, 40) : '今天的线索还没出～',
      state: fresh ? 'working' : leads ? 'idle' : 'sleeping',
      stats: leads ? [{ label: fresh ? '今日线索' : `${leads.date.slice(5)} 线索`, value: leads.rows.length }, { label: '首选', value: leads.picks.length }] : [],
      agents: plain(t, (id) => (id === 'leads' ? line : null)),
      pending: [],
      recent: leads ? [...leads.picks.map((p) => ({ title: p.replace(/\*\*/g, ''), sub: '首选', href: '/live?bridge=leads' })), ...leads.rows.slice(0, 6).map((r) => ({ title: r.cells.slice(0, 2).join(' · '), sub: r.cells.slice(2, 4).join(' · ') || undefined, href: r.links[0]?.url ?? '/live?bridge=leads', at: leads.date }))].slice(0, 10) : [],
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
      const recent: LiveItem[] = actions.slice(0, 8).map((a) => ({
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
    if (t.id === 'boss') return bossRoom(t, bridge)
    if (t.id === 'biz') return bizRoom(t, bridge)
    if (t.id === 'art') return artRoom(t)

    const labels = TEAM_LABELS[t.id as TeamId] ?? []
    const hits = labelled.filter((m) => m.labels.some((l) => labels.includes(l)))
    const urgent = hits.filter((m) => m.labels.includes('需要处理'))
    if (t.id === 'school' && canvas) return schoolRoom(t, hits.map(mailItem), urgent.map(mailItem))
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
      recent: hits.slice(0, 6).map(mailItem),
    }
  }

  // Built last: the room builders above read consts (plain, ...) that are only initialized once declared.
  const teams: LiveTeam[] = TEAMS.map((t): LiveTeam => withActivity(withTasks(t.id === 'dev' ? withRunner(roomOf(t)) : roomOf(t))))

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

  return { at: new Date().toISOString(), weather, weatherWhy, teams, runner, engine, ...(brief ? { brief: { push: brief.push, text: brief.text, at: brief.at } } : {}) }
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
