import type { TeamId } from '@/lib/live/teams'

/** The intro card shown beside an animal when it is picked. Avatars: public/live/sprites/<animal>-emotes.webp */
export type TeamProfile = {
  title: string
  about: string
  tags: [string, string, string]
  motto: string
}

export const TEAM_PROFILES: Record<TeamId, TeamProfile> = {
  mail: {
    title: '收件台 · 邮件管家',
    about:
      '我是蜜柚，守着你的收件箱。新邮件一到，我先打标签、写摘要，该回的替你起好草稿，等你点头才发。很久没打开的订阅我会揪出来，以后还要把各组的消息攒成早报，起床时念给你听。',
    tags: ['邮件分类', '回复草稿', '订阅清理'],
    motto: '嗡——这封我先看过啦！',
  },
  school: {
    title: '学校 · DDL 守望员',
    about: '我是墨白，帮你盯着 Canvas 上的作业和测验，24 小时内到期的一定提前喊你。新课件我会整理成笔记，DDL 和考试也会写进日历。',
    tags: ['Canvas DDL', '课件笔记', '日历同步'],
    motto: '咕，离截止还有一点点时间哦。',
  },
  home: {
    title: '家 · 看家小管家',
    about:
      '我是豆豆，负责看家。NAS 的硬盘、空间和 Docker 容器我每天都巡一遍，Home Assistant 的设备和起床流程也归我管。还有我自己的疫苗、驱虫和美容，到日子我会提醒你。',
    tags: ['NAS 健康', '设备巡检', '豆豆护理'],
    motto: '汪！家里一切正常～',
  },
  lock: {
    title: 'Kero Lock · 产品值班员',
    about:
      '我是青柠，Kero Lock 的值班员。crash 和后端错误、AI 的用量和预算、订阅 / 试用 / 流失，都在我这儿盯着。App Store 评论和 support@ 的来信我也会读，用户报的 bug 会整理成 issue 草稿给你。',
    tags: ['稳定性与成本', '订阅收入', '用户反馈'],
    motto: '呱，今天线上稳稳的。',
  },
  dev: {
    title: '项目 · 工地监工',
    about:
      '我是阿木，管你所有的 repo。夜里跑完的 PR 和 CI 结果我早上汇总给你，GitHub 上各个 repo 的 CI、告警和部署我都看着。办公室里大家的模样是我这组的美术总监做的，家里 NAS 上那位 Claude Code 也归我这组。',
    tags: ['夜间 pipeline', 'Repo 健康', '美术总监'],
    motto: '咔咔咔，昨晚又盖好一层！',
  },
  money: {
    title: '钱和车 · 小小账房',
    about: '我是栗子，帮你记着要花钱的日子。账单和订阅到期前 3 天我会提醒你，车的保养和保险也都记在我的小本本上。',
    tags: ['账单提醒', '订阅到期', '车保养'],
    motto: '松果要存，账单也不能忘。',
  },
}
