// Kero OS teams and agents as Hive Live shows them. Mirrors the Notion
// "Kero OS → Agents" table; edit both when an agent is added.
//
// Shared by the server (/api/live) and the client (components/live), so no
// server-only imports here.

export type TeamId = 'mail' | 'school' | 'home' | 'lock' | 'dev' | 'money'
export type Animal = 'bee' | 'owl' | 'bichon' | 'frog' | 'beaver' | 'squirrel'

export type AgentDef = {
  id: string
  name: string
  /** What it does, one line (shown when it has nothing live to say). */
  does: string
  /** Running today in Hive, or still planned. */
  live: boolean
}

export type TeamDef = {
  id: TeamId
  name: string
  /** The animal and its name (Notion "Hive Live · 美术" → 角色). */
  animal: Animal
  char: string
  /** Pastel room colours: floor, wall, accent. */
  colors: { floor: string; wall: string; accent: string }
  agents: AgentDef[]
}

export const TEAMS: TeamDef[] = [
  {
    id: 'mail',
    name: '收件台',
    animal: 'bee',
    char: '蜜柚',
    colors: { floor: '#f3d9a4', wall: '#fff3cf', accent: '#f2b63d' },
    agents: [
      { id: 'muse-label', name: '邮件分拣', does: '给新邮件打标签、写摘要（开源模型）', live: true },
      { id: 'muse-draft', name: '回复草稿', does: '起草回复，等你批准再发', live: true },
      { id: 'subs', name: '订阅清理', does: '找出很久没打开的订阅', live: true },
      // the plumbing behind the inbox: no animal of its own, shown as status here
      { id: 'sync', name: '邮件同步', does: 'NAS 上的 mail-sync，把 Gmail / Yahoo 的信搬进来', live: true },
      { id: 'relay', name: '值班哨兵', does: 'Cloudflare 上盯同步心跳，出问题发告警邮件；也接 support@ 的来信', live: true },
      { id: 'brief', name: '每日早报', does: '每天早上汇总要你处理的事，推到手机', live: true },
    ],
  },
  {
    id: 'school',
    name: '学校',
    animal: 'owl',
    char: '墨白',
    colors: { floor: '#cfe3b8', wall: '#eef7e2', accent: '#6fae5a' },
    agents: [
      { id: 'ddl', name: 'DDL 守望', does: '盯 Canvas 作业和测验，24 小时内到期就推送（等接上 Canvas）', live: false },
      { id: 'notes', name: '课程资料整理', does: '新课件整理成笔记', live: false },
      { id: 'cal', name: 'Calendar 同步', does: 'DDL 和考试写进日历', live: false },
    ],
  },
  {
    id: 'home',
    name: '家',
    animal: 'bichon',
    char: '豆豆',
    colors: { floor: '#f2c9a8', wall: '#fdeee2', accent: '#e58a5c' },
    agents: [
      { id: 'nas', name: 'NAS 健康', does: '硬盘、空间、Docker 容器', live: false },
      { id: 'devices', name: '设备巡检', does: 'Home Assistant 设备和起床流程', live: false },
      { id: 'doudou', name: '豆豆护理', does: '疫苗、驱虫、美容提醒', live: false },
    ],
  },
  {
    id: 'lock',
    name: 'Kero Lock',
    animal: 'frog',
    char: '青柠',
    colors: { floor: '#bfe6d4', wall: '#e8f7ef', accent: '#3fb58a' },
    agents: [
      { id: 'stability', name: '稳定性', does: 'crash 和后端错误', live: false },
      { id: 'cost', name: '成本', does: 'AI 用量和预算', live: false },
      { id: 'feedback', name: '用户反馈', does: 'App Store 评论和 support@ 邮件', live: false },
      { id: 'revenue', name: '收入', does: '订阅、试用、流失', live: false },
      { id: 'bugs', name: 'Bug 开 issue', does: '用户报 bug 的邮件变成 issue 草稿', live: false },
    ],
  },
  {
    id: 'dev',
    name: '项目',
    animal: 'beaver',
    char: '阿木',
    colors: { floor: '#d9c8ec', wall: '#f3ecfb', accent: '#9b7ad1' },
    agents: [
      { id: 'pipeline', name: '夜间 pipeline 汇总', does: '夜里的 PR 和 CI 结果', live: false },
      { id: 'repos', name: 'Repo 健康', does: 'GitHub 上所有 repo 的 CI、告警、部署', live: false },
      // These two work outside Kero Office (in Claude sessions), so the office cannot see them move.
      { id: 'art', name: '美术总监', does: '办公室的角色和场景：概念图 → Tripo → GLB。在 Claude 对话里干活', live: true },
      { id: 'home-claude', name: '家里的 Claude Code', does: '在 NAS 上值守，接渲染收尾、夜间 pipeline 这类长活。任务从 Claude 对话里转给它', live: true },
    ],
  },
  {
    id: 'money',
    name: '钱和车',
    animal: 'squirrel',
    char: '栗子',
    colors: { floor: '#e6cfb4', wall: '#f8efe4', accent: '#b07d4f' },
    agents: [
      { id: 'bills', name: '账单订阅', does: '到期前 3 天提醒', live: false },
      { id: 'car', name: '车保养', does: '车的保养和保险', live: false },
    ],
  },
]

/** Muse labels that belong to each room (counted from the inbox). */
export const TEAM_LABELS: Partial<Record<TeamId, string[]>> = {
  school: ['学校'],
  lock: ['Lock 用户', 'Apple 审核'],
  dev: ['开发'],
  money: ['账单'],
}

// ── What /api/live returns ─────────────────────────────

export type AgentState = 'working' | 'idle' | 'sleeping' | 'planned'

export type LiveAgent = { id: string; name: string; state: AgentState; line: string }
export type LiveItem = { title: string; sub?: string; href?: string; at?: string }

/** working: the animal is on it · done: answered · waiting: noted, needs something not wired up yet */
export type TaskStatus = 'working' | 'done' | 'waiting' | 'failed'
export type LiveTask = { id: string; team: TeamId; text: string; reply?: string; /** id of the model that answered */ model?: string; status: TaskStatus; at: string }

export type LiveTeam = {
  id: TeamId
  /** Short live line for the speech bubble. */
  bubble: string
  /** The character's overall mood in the room. */
  state: AgentState | 'alert'
  stats: Array<{ label: string; value: string | number }>
  agents: LiveAgent[]
  /** Things waiting on Jason: shown as "!" over the character. */
  pending: LiveItem[]
  recent: LiveItem[]
  /** tasks Jason gave this animal that are still open (working or waiting) */
  openTasks?: number
}

export type Weather = 'sunny' | 'cloudy' | 'rain' | 'storm'

export type LiveData = {
  at: string
  weather: Weather
  weatherWhy: string
  teams: LiveTeam[]
  /** everyone is in a meeting (e.g. a calendar event right now); the dock can also start one by hand */
  meeting?: boolean
  /** today's morning brief, once Muse has written it */
  brief?: { push: string; text: string; at: string }
}
