// Kero OS teams and agents as Kero Office Live shows them. Mirrors the Notion
// "Kero OS → Agents" table; edit both when an agent is added.
//
// Shared by the server (/api/live) and the client (components/live), so no
// server-only imports here.

export type TeamId = 'mail' | 'boss' | 'ops' | 'dev' | 'art' | 'biz' | 'lock' | 'school' | 'home' | 'money'
export type Animal = 'bee' | 'fox' | 'hedgehog' | 'beaver' | 'panda' | 'penguin' | 'frog' | 'owl' | 'bichon' | 'squirrel'

export const ANIMAL_EMOJI: Record<Animal, string> = {
  bee: '🐝',
  fox: '🦊',
  hedgehog: '🦔',
  beaver: '🦫',
  panda: '🐼',
  penguin: '🐧',
  frog: '🐸',
  owl: '🦉',
  bichon: '🐶',
  squirrel: '🐿️',
}

/**
 * Animals that already have their art: a GLB in public/live/characters/ and an emote sheet in public/live/sprites/.
 * The others (Kero-Bridge task 029) show their emoji until theirs exist, and are not in the 3D office yet.
 */
export const HAS_ART: ReadonlySet<Animal> = new Set<Animal>(['bee', 'fox', 'hedgehog', 'beaver', 'panda', 'penguin', 'frog', 'owl', 'bichon', 'squirrel'])

export type AgentDef = {
  id: string
  name: string
  /** What it does, one line (shown when it has nothing live to say). */
  does: string
  /** Running today in Kero Office, or still planned. */
  live: boolean
}

export type TeamDef = {
  id: TeamId
  name: string
  /** The animal and its name (Notion "Kero Office Live · 美术" → 角色). */
  animal: Animal
  char: string
  /** Pastel room colours: floor, wall, accent. */
  colors: { floor: string; wall: string; accent: string }
  agents: AgentDef[]
}

// Order = the 团队 list, top to bottom (Kero-Bridge task 029: 10 animals, at most 3 agents each).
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
    ],
  },
  {
    id: 'boss',
    name: '总管',
    animal: 'fox',
    char: '小橘',
    colors: { floor: '#f5cfae', wall: '#fff0e3', accent: '#ee8a3c' },
    agents: [
      { id: 'brief', name: '每日早报', does: '每天早上汇总要你处理的事，推到手机', live: true },
    ],
  },
  {
    id: 'ops',
    name: '值班运维',
    animal: 'hedgehog',
    char: '球球',
    colors: { floor: '#ddd3c8', wall: '#f6f1ea', accent: '#8f7a66' },
    agents: [
      { id: 'sync', name: '邮件同步', does: 'NAS 上的 mail-sync，把 Gmail / Yahoo 的信搬进来', live: true },
      { id: 'relay', name: '值班哨兵', does: 'Cloudflare 上盯同步心跳，出问题发告警邮件；也接 support@ 的来信', live: true },
      { id: 'nas', name: 'NAS 健康', does: '硬盘、空间、Docker 容器', live: false },
    ],
  },
  {
    id: 'dev',
    name: '项目',
    animal: 'beaver',
    char: '阿木',
    colors: { floor: '#d9c8ec', wall: '#f3ecfb', accent: '#9b7ad1' },
    agents: [
      // works outside Kero Office, so the office cannot see it move
      { id: 'home-claude', name: '家里的 Claude Code', does: '在 NAS 上值守，接渲染收尾、夜间 pipeline 这类长活。任务从 Claude 对话里转给它', live: true },
      { id: 'pipeline', name: '夜间 pipeline 汇总', does: '夜里的 PR 和 CI 结果', live: false },
      { id: 'repos', name: 'Repo 健康', does: 'GitHub 上所有 repo 的 CI、告警、部署', live: false },
    ],
  },
  {
    id: 'art',
    name: '美术',
    animal: 'panda',
    char: '团子',
    colors: { floor: '#e9d6dc', wall: '#fbf1f4', accent: '#d97a98' },
    agents: [
      // works in Claude sessions, so the office cannot see it move
      { id: 'art', name: '美术总监', does: '办公室的角色和场景、Stream Deck 图标、影片：概念图 → Tripo → GLB。在 Claude 对话里干活', live: true },
    ],
  },
  {
    id: 'biz',
    name: '接单',
    animal: 'penguin',
    char: '波波',
    colors: { floor: '#c9dcef', wall: '#edf4fb', accent: '#4d8fd0' },
    agents: [
      { id: 'leads', name: '每日线索', does: '每天找接单线索，挑出首选，写进 leads/', live: true },
      { id: 'proposal', name: '网站提案', does: '给看中的线索起草网站提案', live: false },
    ],
  },
  {
    id: 'lock',
    name: 'Kero Lock',
    animal: 'frog',
    char: '青柠',
    colors: { floor: '#bfe6d4', wall: '#e8f7ef', accent: '#3fb58a' },
    agents: [
      { id: 'stability', name: '稳定性 + 成本', does: 'crash 和后端错误；AI 用量和预算', live: false },
      { id: 'feedback', name: '用户反馈 + Bug', does: 'App Store 评论和 support@ 邮件；用户报 bug 的邮件变成 issue 草稿', live: false },
      { id: 'revenue', name: '收入', does: '订阅、试用、流失', live: false },
    ],
  },
  {
    id: 'school',
    name: '学校',
    animal: 'owl',
    char: '墨白',
    colors: { floor: '#cfe3b8', wall: '#eef7e2', accent: '#6fae5a' },
    agents: [
      { id: 'classes', name: '课表', does: '每周的课和单日变动，在日程里看；交给家里的 Luna 叫你起床', live: true },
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
      { id: 'luna', name: 'Luna 管家', does: '交给豆豆的事由家里 Home Assistant 的 Luna 来办：开关灯、看温度和天气、家里设备的状态（要在引擎里接上 HA）', live: true },
      { id: 'devices', name: '设备巡检', does: 'Home Assistant 设备和起床流程（课表已能订阅：日程 → 课表 → 接上家里的 Luna）', live: false },
      { id: 'doudou', name: '豆豆护理', does: '疫苗、驱虫、美容提醒', live: false },
    ],
  },
  {
    id: 'money',
    name: '钱和车',
    animal: 'squirrel',
    char: '栗子',
    colors: { floor: '#e6cfb4', wall: '#f8efe4', accent: '#b07d4f' },
    agents: [
      { id: 'bills', name: '缴费提醒', does: '蜜柚转来的账单：信用卡、保险、水电话费，到期前 3 天提醒', live: true },
      { id: 'appt', name: '预约', does: '医生、牙医这类预约，进日程，前一天提醒', live: true },
      { id: 'car', name: '车保养', does: '车的保养和保险', live: false },
    ],
  },
]

/**
 * The animals in the 3D office, in the order the scenes were laid out for (desks are handed out by index, so this
 * order must not change). The last four have desks since task 029 step 3 (third row + the boss's desk in the
 * front-left corner since the 2026-12 bigger office) and walk in once their art exists (HAS_ART).
 */
const SCENE_ORDER: TeamId[] = ['mail', 'school', 'home', 'lock', 'dev', 'money', 'ops', 'art', 'biz', 'boss']
export const SCENE_TEAMS: TeamDef[] = SCENE_ORDER.map((id) => TEAMS.find((t) => t.id === id)!).filter((t) => HAS_ART.has(t.animal))
export const inScene = (id: TeamId) => SCENE_TEAMS.some((t) => t.id === id)

/** Muse labels that belong to each room (counted from the inbox). */
export const TEAM_LABELS: Partial<Record<TeamId, string[]>> = {
  school: ['学校'],
  lock: ['Lock 用户', 'Apple 审核'],
  dev: ['开发'],
  money: ['账单', '预约'],
}

// ── What /api/live returns ─────────────────────────────

export type AgentState = 'working' | 'idle' | 'sleeping' | 'planned'

export type LiveAgent = { id: string; name: string; state: AgentState; line: string }
export type LiveItem = { title: string; sub?: string; href?: string; at?: string }

/** One real thing an animal did (lib/live/activity.ts). */
export type LiveEventKind = 'start' | 'done' | 'blocked' | 'error' | 'needs_you' | 'handoff'
export type LiveEvent = { kind: LiveEventKind; text: string; /** "3 分钟前" */ at: string; iso: string; to?: TeamId; from?: TeamId
  /** the claude.ai project and thread it came from, when it did (lib/live/activity.ts EventSource) */
  project?: string; thread?: string }

/** working: the animal is on it · done: answered · waiting: noted, needs something not wired up yet */
export type TaskStatus = 'working' | 'done' | 'waiting' | 'failed'
export type LiveTask = { id: string; team: TeamId; text: string; reply?: string; /** id of the model that answered */ model?: string; status: TaskStatus; at: string
  /** waiting for Jason's Claude to pick it up (his PC's engine is not running, or busy) */
  queued?: boolean }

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
  /** really doing something right now (a task Jason handed over is running):
   *  the only time the little "typing" dots show over the character in the overview */
  active?: boolean
  /** 动态: what this animal really did lately, newest first (only real events, nothing inferred) */
  feed?: LiveEvent[]
  /** 栗子 only: bills and appointments coming up that are not already in `pending` (lib/money/notebook.ts) */
  notebook?: LiveNote[]
}

/** One line in 栗子's notebook. `pay` lines get a 「交了」 button (marks the mail 已处理). */
export type LiveNote = { mailId: string; kind: 'pay' | 'appt'; title: string; sub: string; href: string }

export type Weather = 'sunny' | 'cloudy' | 'rain' | 'storm'

export type LiveData = {
  at: string
  weather: Weather
  weatherWhy: string
  teams: LiveTeam[]
  /** everyone is in a meeting (e.g. a calendar event right now); the dock can also start one by hand */
  meeting?: boolean
  /** Jason's own Claude (engine/) is online: animals answer with it instead of the office's models */
  engine?: boolean
  /** today's morning brief, once Muse has written it */
  brief?: { push: string; text: string; at: string }
}
