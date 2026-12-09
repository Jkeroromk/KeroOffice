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
      '我是蜜柚，守着你的收件箱。新邮件一到，我先打标签、写摘要，该回的替你起好草稿，等你点头才发。很久没打开的订阅我也会揪出来。',
    tags: ['邮件分类', '回复草稿', '订阅清理'],
    motto: '嗡——这封我先看过啦！',
  },
  boss: {
    title: '总管 · 大管家',
    about:
      '我是小橘，大家的总管。会议室我来主持，每天早上的早报是我写的，真要你拍板的事才推给你。',
    tags: ['主持会议', '每日早报', '替你把关'],
    motto: '嗯哼，这件我来拿主意。',
  },
  ops: {
    title: '值班运维 · 守夜员',
    about:
      '我是球球，管办公室的水电煤。NAS 上的邮件同步、Cloudflare 上的值班哨兵都归我，同步一出错我就竖起刺来喊人。以后 NAS 的硬盘、空间和 Docker 容器也由我巡。',
    tags: ['邮件同步', '值班告警', 'NAS 健康'],
    motto: '呼噜……不对，我醒着！一切正常。',
  },
  art: {
    title: '美术 · 美术总监',
    about:
      '我是团子，办公室里大家的模样、屋顶的场景、Stream Deck 的小图标和影片都是我画的：先出概念图，再用 Tripo 做成 3D。我的活在 Claude 对话里干，这边看不到我动笔。',
    tags: ['角色和场景', 'Stream Deck 图标', '影片'],
    motto: '嗷呜，再改一版就好看了！',
  },
  biz: {
    title: '接单 · 跑业务',
    about: '我是波波，每天出门找接单的线索，挑出最值得做的写进 leads/。以后还会替看中的线索起草网站提案。',
    tags: ['每日线索', '首选推荐', '网站提案'],
    motto: '嘎！今天的鱼……啊不，线索来了。',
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
      '我是豆豆，也是家里的管家 Luna：交给我的事由 Home Assistant 里的 Luna 来办，开关灯、看温度、设备状态都行，和你在家喊「Hey Luna」是同一个她。起床流程也归我管。还有我自己的疫苗、驱虫和美容，到日子我会提醒你。',
    tags: ['Luna 管家', '起床流程', '豆豆护理'],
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
      '我是阿木，管你所有的 repo。家里那位 Claude Code 接的任务都在我这儿，夜里跑完的 PR 和 CI 结果我早上汇总给你，GitHub 上各个 repo 的 CI、告警和部署我都看着。',
    tags: ['Claude Code 任务', '夜间 pipeline', 'Repo 健康'],
    motto: '咔咔咔，昨晚又盖好一层！',
  },
  money: {
    title: '钱和车 · 小小账房',
    about: '我是栗子，帮你记着要花钱和要赴约的日子。蜜柚把信用卡、保险、水电话费这些要交钱的邮件转给我，到期前 3 天我提醒你；医生、牙医的预约我写进日程，前一天叫你。车的保养也记在我的小本本上。',
    tags: ['缴费提醒', '预约', '车保养'],
    motto: '松果要存，账单也不能忘。',
  },
}
