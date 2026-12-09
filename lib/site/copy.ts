// Words for the official site (app/page.tsx in Chinese, app/en/page.tsx in English).
// Anything marked `local` describes the local-first desktop app (engine + SQLite + keychain on the
// user's own PC) and only shows once NEXT_PUBLIC_SITE_LOCAL_FIRST=1, i.e. once that version ships.

export type Lang = 'zh' | 'en'

type Animal = 'bee' | 'fox' | 'hedgehog' | 'panda' | 'penguin' | 'owl' | 'bichon' | 'frog' | 'beaver' | 'squirrel'

export type SiteCopy = {
  meta: { title: string; description: string }
  nav: { team: string; news: string; local: string; styles: string; download: string; faq: string; label: string }
  lang: { label: string; other: string; otherHref: string }
  hero: {
    eyebrow: string
    title: string
    lead: string
    download: string
    meet: string
    hint: string
    why: string
    alt: string
    bubble: string
    counts: [string, string, string]
    badges: { text: string; local?: boolean }[]
  }
  team: {
    title: string
    lead: string
    main: { animal: Animal; name: string; kind: string; room: string; about: string; tags: [string, string, string]; motto: string; tint: string }[]
    optionalTitle: string
    optional: { animal: Animal; name: string; room: string; about: string; tint: string }[]
    note: string
  }
  states: { title: string; lead: string; items: { img: string; alt: string; title: string; text: string; ask?: boolean }[] }
  news: { title: string; lead: string; items: { file: string; alt: string; title: string; text: string; wide?: boolean }[] }
  panel: {
    title: string
    lead: string
    steps: { b: string; t: string }[]
    room: string
    who: string
    say: string
    stats: [string, string][]
    ask: string
    waiting: string
    items: [string, string][]
    cta: string
    caption: string
  }
  local: {
    title: string
    lead: string
    points: { icon: 'lock' | 'user' | 'send'; b: string; t: string }[]
    computer: string
    chips: string[]
    computerNote: string
    aiTitle: string
    ai: { name: string; tag: string; tone: 'ok' | 'warn' | 'plain' }[]
    cards: { title: string; text: string; code?: string }[]
  }
  onboarding: { title: string; lead: string; steps: { animal?: Animal; b: string; t: string }[] }
  styles: { title: string; lead: string; items: { file: string; name: string }[]; moreTitle: string; more: { file: string; name: string }[] }
  faq: { title: string; items: { q: string; a: string; local?: boolean }[] }
  download: {
    title: string
    desktop: { name: string; meta: string; text: string; cta: string; open: string; note: string }
    deck: { name: string; meta: string; text: string; cta: string; steps: string[] }
    phone: { name: string; meta: string; text: string; textLocal: string }
  }
  footer: string
}

export const SITE_COPY: Record<Lang, SiteCopy> = {
  zh: {
    meta: {
      title: 'Kero Office · 你的小动物办公室',
      description: '十只小动物替你看邮件、盯作业、管项目，有事才叫你。Windows 桌面版、Stream Deck 插件和手机提醒。',
    },
    nav: { team: '同事们', news: '最近上新', local: '数据在哪', styles: '办公室', download: '下载', faq: '常见问题', label: '主导航' },
    lang: { label: '语言 / Language', other: 'EN', otherHref: '/en' },
    hero: {
      eyebrow: '一个人的 AI 小公司',
      title: '你的小动物办公室',
      lead: '蜜柚看邮件，墨白盯作业，阿木管项目……十个小同事各管一摊，有事才叫你。谁在忙、谁卡住了、谁在等你，抬头看一眼办公室就知道。',
      download: '下载 Windows 版',
      meet: '认识一下同事们',
      hint: 'Windows 10 / 11 · 安装时可能提示「未知发布者」，',
      why: '为什么？',
      alt: 'Kero Office 的城市屋顶办公室：红砖楼顶上的开放办公室和屋顶花园',
      bubble: '蜜柚：这封要你回一下！',
      counts: ['3 在干活', '1 等你', '2 休息'],
      badges: [{ text: '数据只存在你的电脑上', local: true }, { text: '不用注册账号', local: true }, { text: '有事才叫你' }],
    },
    team: {
      title: '先认识两位主力',
      lead: '邮件和作业，是每天最容易漏掉的两件事。',
      main: [
        {
          animal: 'bee', name: '蜜柚', kind: '小蜜蜂', room: '收件台', tint: '#fff3cf',
          about: '新邮件先打标签、写摘要，该回的替你起好草稿，等你点头才发。很久没打开的订阅，她也会揪出来。',
          tags: ['邮件分类', '回复草稿', '订阅清理'], motto: '“嗡——这封我先看过啦！”',
        },
        {
          animal: 'owl', name: '墨白', kind: '猫头鹰', room: '学校', tint: '#eef7e2',
          about: '盯着 Canvas 上的作业和测验，24 小时内到期的一定提前喊你，DDL 和考试也帮你记进日历。',
          tags: ['Canvas DDL', '课件笔记', '日历同步'], motto: '“咕，离截止还有一点点时间哦。”',
        },
      ],
      optionalTitle: '可选房间：用得上就打开',
      optional: [
        { animal: 'fox', name: '小橘', room: '总管', about: '主持会议室，每天早上把要你处理的事汇成一份早报。', tint: '#fff0e3' },
        { animal: 'beaver', name: '阿木', room: '项目', about: '看着你的 repo、CI 和部署，每早汇总。', tint: '#f3ecfb' },
        { animal: 'hedgehog', name: '球球', room: '值班运维', about: '盯着同步和服务器心跳，出问题第一个喊你。', tint: '#f6f1ea' },
        { animal: 'panda', name: '团子', room: '美术', about: '帮你出概念图、图标和场景草稿。', tint: '#fbf1f4' },
        { animal: 'penguin', name: '波波', room: '接单', about: '每天找接单线索，挑出值得跟进的那几条。', tint: '#edf4fb' },
        { animal: 'bichon', name: '豆豆', room: '家', about: '巡查 NAS 和智能设备，记着宠物的疫苗。', tint: '#fdeee2' },
        { animal: 'frog', name: '青柠', room: '产品值班', about: '盯你自己做的 app：崩溃、成本和反馈。', tint: '#e8f7ef' },
        { animal: 'squirrel', name: '栗子', room: '钱和车', about: '蜜柚转来的账单和预约，到期前提醒你。', tint: '#f8efe4' },
      ],
      note: '名字都可以改，用不上的房间关掉就好。',
    },
    states: {
      title: '看表情就知道谁在忙',
      lead: '只有等你的那只会冒气泡。点它一下，就能看到做到哪一步，当场批准、驳回或改方向。',
      items: [
        { img: 'beaver-working', alt: '阿木正在干活的表情', title: '在干活', text: '真的在跑任务才坐到工位上打字，名牌上写着在做哪一件。' },
        { img: 'bee-waiting', alt: '蜜柚举手等你的表情', title: '等你处理', text: '头上冒「!」，手机同时收到一条提醒。', ask: true },
        { img: 'owl-done', alt: '墨白做完了的开心表情', title: '做完了', text: '结果放到你的桌上，点开就能看。' },
        { img: 'bichon-sleeping', alt: '豆豆在睡觉的表情', title: '在睡觉', text: '还没接上它要用的东西，点它就去设置。' },
      ],
    },
    news: {
      title: '最近上新',
      lead: '新来了四位同事，办公室也更像一间真的办公室了。',
      items: [
        { file: 'feed-desktop', wide: true, alt: '电脑上的办公室：左边是团队列表，右边是小橘的房间和带时间的动态', title: '每件事都有「动态」', text: '只有真的在干活的那只才会坐到工位上打字。点开它，「动态」里按时间列着刚做完的每一件事：几分钟前转来什么、几点写好早报，一目了然。' },
        { file: 'meeting-phone', alt: '手机上的会议室：小橘主持，早报和大家的回答都在一个群聊里', title: '会议室', text: '小橘主持的群聊：早报、等你拍板的事都在这里。@ 谁就是谁来回答。手机底部一排导航，办公室、会议室、任务、邮箱、团队一点就到。' },
        { file: 'school-phone', alt: '手机上墨白的学校房间：一个作业 24 小时内到期', title: '等你的才冒「!」', text: '墨白发现 24 小时内要交的作业，头上就冒「!」。点开就能看到还剩几个小时，也能直接给它布置任务。' },
      ],
    },
    panel: {
      title: '点一下，就是它的房间',
      lead: '每只小动物都有自己的面板：在忙什么、攒了几件事、哪些在等你，一屏看完。',
      steps: [
        { b: '看数字', t: '未读、要处理、草稿待批，不用翻收件箱。' },
        { b: '派活', t: '在输入框里直接说「想让蜜柚做什么」。' },
        { b: '处理等你的事', t: '点开一条就能回，草稿批准了才会发出去。' },
      ],
      room: '收件台',
      who: '蜜柚 · 等你',
      say: '有 2 封邮件在等你回复',
      stats: [['12', '未读'], ['2', '要处理'], ['1', '草稿待批']],
      ask: '想让蜜柚做什么？',
      waiting: '等你处理',
      items: [['课程通知：下周课程调整', '需要你回复 · 10 分钟前'], ['账单：本月话费', '草稿已写好 · 1 小时前']],
      cta: '打开收件台 →',
      caption: '界面示意',
    },
    local: {
      title: '你的数据，只住在你的电脑里',
      lead: 'Kero Office 自带一个本地引擎。邮件、作业、AI 设置都存在这台电脑上，不经过我们的任何服务器——我们手上根本没有你的数据，也不替任何人保管邮箱密码。',
      points: [
        { icon: 'lock', b: '密码放进系统钥匙串', t: '邮箱应用密码、Canvas token、AI key 都交给 Windows 凭据管理器保管。' },
        { icon: 'user', b: '不用注册账号', t: '没有登录，这台电脑本身就是你的身份。断网也能打开办公室。' },
        { icon: 'send', b: '发信一定等你点头', t: '回复草稿要你批准才会发出；手机提醒只有一句话，不带邮件正文。' },
      ],
      computer: '你的电脑',
      chips: ['办公室界面', '本地引擎', '邮件和任务', '钥匙串'],
      computerNote: '引擎直接去你的邮箱和 Canvas 取数据，中间没有我们。',
      aiTitle: 'AI 用哪个，你说了算',
      ai: [
        { name: '本地 Ollama', tag: '不离开电脑', tone: 'ok' },
        { name: '你自己的 API key', tag: '邮件会发给那家 AI 公司', tone: 'warn' },
        { name: '先不用 AI', tag: '照样收信、看作业', tone: 'plain' },
      ],
      cards: [
        { title: '数据放在哪', code: '%APPDATA%\\Kero Office\\', text: '打开这个文件夹，就能看到全部数据。' },
        { title: '想彻底清空', text: '删掉上面那个文件夹，再到 Windows「凭据管理器」里删掉 Kero Office 的条目，就什么都不剩了。' },
        { title: '源码即将公开', text: '到时每一行代码都能自己查：数据到底去了哪里，一目了然。' },
      ],
    },
    onboarding: {
      title: '5 分钟，大家就上班了',
      lead: '设置就在办公室里进行：每接好一样，对应的小动物就醒来开工。每一步都能跳过，以后再补。',
      steps: [
        { b: '选在这台电脑上用', t: '十只小动物排排站，跟你打个招呼。' },
        { animal: 'bee', b: '连邮箱 · 蜜柚上班', t: 'Gmail、Outlook、Yahoo、iCloud 都有图文步骤，当场测试连接。' },
        { animal: 'owl', b: '连学校 · 墨白上班', t: '粘贴 Canvas 的日历订阅链接就行。' },
        { b: '选 AI、开手机提醒', t: 'AI 三选一；扫个二维码，提醒推到手机上。' },
        { b: '进办公室', t: '接好的在干活，没接的在睡觉。第一批邮件分完，蜜柚就来报到。' },
      ],
    },
    styles: {
      title: '现在的办公室：城市屋顶',
      lead: '红砖楼顶上的开放办公室，带会议室和屋顶花园。早上、傍晚、夜里，跟着你的时间变。',
      items: [
        { file: 'loft-morning', name: '早上' },
        { file: 'loft-dusk', name: '傍晚' },
        { file: 'loft-night', name: '夜里' },
      ],
      moreTitle: '换个地方上班：同一群同事，更多风格陆续推出',
      more: [
        { file: 'island', name: '热带海岛' },
        { file: 'japan', name: '日式乡间' },
        { file: 'cabin', name: '木屋壁炉' },
        { file: 'greenhouse', name: '温室花园' },
        { file: 'macaron', name: '马卡龙小屋' },
      ],
    },
    faq: {
      title: '常见问题',
      items: [
        { local: true, q: 'Gmail 为什么要用「应用专用密码」？安全吗？', a: '应用专用密码不是你的 Google 主密码，只能用来收发邮件，随时可以在 Google 账号里单独撤销。它存在你电脑的系统钥匙串里，不会发给我们。' },
        { local: true, q: '用自己的 AI key 时，邮件会发给谁？', a: '只发给你选的那家 AI 公司，用来打标签和写摘要，按它的隐私政策处理。介意的话，选本地 Ollama 或者先不用 AI，邮件就不会离开你的电脑。' },
        { q: '为什么 Windows 提示「未知发布者」？', a: '安装包还没有购买付费的代码签名证书，所以 Windows 认不出发布者，并不代表有病毒。点「更多信息 → 仍要运行」即可。' },
        { local: true, q: '能在多台电脑或手机上一起用吗？', a: '默认的数据只在一台电脑上；手机可以收提醒。想在多台设备上看同一个办公室，可以连接你自己的服务器（进阶用法）。' },
        { q: '小动物用的是什么 AI？', a: '用你自己的 Claude（你自己的订阅）。在你电脑或 NAS 上开着 Kero Engine，动物们就用它想事情；Engine 没开的时候，交代的事先排着（最多一天），开了就接着办，早报改发只列事实的简版。Engine 只回答问题、写草稿，不会动你电脑上的文件，发邮件这类对外的事还是要你点头。你写给它的「我是怎么做事的」笔记只存在你自己的设备上。' },
        { q: '有 Mac 版吗？', a: '现在只有 Windows 10 / 11 版。' },
      ],
    },
    download: {
      title: '下载',
      desktop: {
        name: 'Kero Office 桌面版',
        meta: 'Windows 10 / 11',
        text: '办公室本体：托盘常驻，Ctrl + Shift + H 随时呼出，自动更新。',
        cta: '下载 Windows 版',
        open: '已经装好了？打开 Kero Office',
        note: 'Windows 提示「未知发布者」时，点「更多信息 → 仍要运行」。',
      },
      deck: {
        name: 'KeroDeck',
        meta: 'Stream Deck 插件',
        text: '一只动物一个键：表情就是它现在的状态，按一下直接打开它的房间。',
        cta: '下载插件',
        steps: ['双击 KeroDeck.streamDeckPlugin 安装（已装过会直接更新）', '在 Stream Deck 里把「Kero Office」分类下的键拖上去'],
      },
      phone: {
        name: '手机提醒',
        meta: 'iPhone / Android',
        text: '用手机浏览器打开这个网址并登录，「添加到主屏幕」，再在办公室里打开推送。',
        textLocal: '装好桌面版后扫一下二维码，要你处理的事就会推到手机上。',
      },
    },
    footer: 'Kero Office · 一个人的 AI 小公司 · by Jkeroro',
  },

  en: {
    meta: {
      title: 'Kero Office · Your little animal office',
      description: 'Ten little animals read your mail, watch your homework and mind your projects, and only call you when it matters. Windows app, Stream Deck plugin and phone alerts.',
    },
    nav: { team: 'The team', news: 'What’s new', local: 'Your data', styles: 'The office', download: 'Download', faq: 'FAQ', label: 'Main' },
    lang: { label: 'Language / 语言', other: '中文', otherHref: '/' },
    hero: {
      eyebrow: 'A one-person AI company',
      title: 'Your little animal office',
      lead: 'Miyou reads your mail, Mobai watches your homework, Amu minds your projects… Ten little coworkers each run their own corner and only call you when it matters. Who’s busy, who’s stuck, who’s waiting on you: one glance at the office tells you.',
      download: 'Download for Windows',
      meet: 'Meet the team',
      hint: 'Windows 10 / 11 · Windows may say “Unknown publisher”. ',
      why: 'Why?',
      alt: 'Kero Office’s city rooftop office: an open office and roof garden on a red-brick building',
      bubble: 'Miyou: this one needs your reply!',
      counts: ['3 working', '1 needs you', '2 resting'],
      badges: [{ text: 'Your data stays on your PC', local: true }, { text: 'No account needed', local: true }, { text: 'Only pings you when it matters' }],
    },
    team: {
      title: 'Meet the two regulars',
      lead: 'Mail and homework: the two things that slip through the cracks every day.',
      main: [
        {
          animal: 'bee', name: 'Miyou', kind: 'bee', room: 'Mail desk', tint: '#fff3cf',
          about: 'Labels and summarizes new mail, drafts the replies that need one, and sends only after you say yes. She also sniffs out subscriptions you never open.',
          tags: ['Sorting', 'Reply drafts', 'Unsubscribe'], motto: '“Bzz — I’ve read this one for you!”',
        },
        {
          animal: 'owl', name: 'Mobai', kind: 'owl', room: 'School', tint: '#eef7e2',
          about: 'Watches your Canvas assignments and quizzes, warns you before anything due within 24 hours, and puts deadlines and exams on your calendar.',
          tags: ['Canvas deadlines', 'Lecture notes', 'Calendar sync'], motto: '“Hoo, there’s still a little time before the deadline.”',
        },
      ],
      optionalTitle: 'Optional rooms: switch on what you need',
      optional: [
        { animal: 'fox', name: 'Xiaoju', room: 'Manager', about: 'Hosts the meeting room and writes a morning brief of what needs you.', tint: '#fff0e3' },
        { animal: 'beaver', name: 'Amu', room: 'Projects', about: 'Watches your repos, CI and deploys; morning roundup.', tint: '#f3ecfb' },
        { animal: 'hedgehog', name: 'Qiuqiu', room: 'On duty', about: 'Watches syncs and server heartbeats; first to shout when one stops.', tint: '#f6f1ea' },
        { animal: 'panda', name: 'Tuanzi', room: 'Art', about: 'Sketches concept art, icons and scene drafts for you.', tint: '#fbf1f4' },
        { animal: 'penguin', name: 'Bobo', room: 'Leads', about: 'Finds freelance leads every day and picks the few worth chasing.', tint: '#edf4fb' },
        { animal: 'bichon', name: 'Doudou', room: 'Home', about: 'Checks your NAS and devices; remembers pet shots.', tint: '#fdeee2' },
        { animal: 'frog', name: 'Qingning', room: 'On call', about: 'Watches an app you’ve built: crashes, costs, feedback.', tint: '#e8f7ef' },
        { animal: 'squirrel', name: 'Lizi', room: 'Money & car', about: 'Bills and appointments from Miyou, a reminder before each.', tint: '#f8efe4' },
      ],
      note: 'Rename anyone, and switch off rooms you don’t need.',
    },
    states: {
      title: 'Read their faces, know who’s busy',
      lead: 'Only the one waiting on you gets a bubble. Tap it to see how far it got, then approve, reject or redirect right there.',
      items: [
        { img: 'beaver-working', alt: 'Amu hard at work', title: 'Working', text: 'Only sits down to type when it’s really running a task; the name tag says which one.' },
        { img: 'bee-waiting', alt: 'Miyou raising a hand for you', title: 'Needs you', text: 'A “!” pops up, and your phone gets a ping.', ask: true },
        { img: 'owl-done', alt: 'Mobai happy and done', title: 'Done', text: 'The result lands on your desk. Tap to open.' },
        { img: 'bichon-sleeping', alt: 'Doudou asleep', title: 'Asleep', text: 'Not connected yet. Tap to set it up.' },
      ],
    },
    news: {
      title: 'What’s new',
      lead: 'Four new coworkers moved in, and the office feels more like a real office.',
      items: [
        { file: 'feed-desktop', wide: true, alt: 'The office on a computer: the team list on the left, Xiaoju’s room and its timed activity feed on the right', title: 'Every job leaves a trace', text: 'Only the animals that are really working sit down at a desk and type. Open one and its activity feed lists what it just did, with times: what came in a minute ago, when the morning brief was written.' },
        { file: 'meeting-phone', alt: 'The meeting room on a phone: Xiaoju hosts, with the morning brief and everyone’s answers in one group chat', title: 'Meeting room', text: 'A group chat hosted by Xiaoju: the morning brief and everything waiting on your call. @ someone and they answer. On a phone, a bottom bar takes you to the office, meeting room, tasks, mail and team.' },
        { file: 'school-phone', alt: 'Mobai’s school room on a phone: one assignment due within 24 hours', title: 'A “!” only when it needs you', text: 'When Mobai spots homework due within 24 hours, a “!” pops up. Open it to see the hours left, or hand Mobai a task right there.' },
      ],
    },
    panel: {
      title: 'Tap an animal, open its room',
      lead: 'Every animal has its own panel: what it’s doing, what’s piled up, and what’s waiting on you, on one screen.',
      steps: [
        { b: 'See the numbers', t: 'unread, to handle, drafts to approve. No inbox digging.' },
        { b: 'Hand out work', t: 'just type what you’d like Miyou to do.' },
        { b: 'Clear what’s waiting', t: 'open an item to reply; drafts go out only once you approve.' },
      ],
      room: 'Mail desk',
      who: 'Miyou · needs you',
      say: '2 emails are waiting for your reply',
      stats: [['12', 'Unread'], ['2', 'To handle'], ['1', 'Drafts']],
      ask: 'What should Miyou do?',
      waiting: 'Waiting on you',
      items: [['Course notice: schedule change next week', 'Needs your reply · 10 min ago'], ['Bill: this month’s phone plan', 'Draft ready · 1 hr ago']],
      cta: 'Open the mail desk →',
      caption: 'Interface sketch',
    },
    local: {
      title: 'Your data lives on your computer. Only there.',
      lead: 'Kero Office brings its own local engine. Your mail, homework and AI settings are stored on this computer and never pass through a server of ours — we simply don’t have your data, and we never hold anyone’s email password.',
      points: [
        { icon: 'lock', b: 'Passwords go in your system keychain', t: 'email app passwords, Canvas tokens and AI keys are kept by Windows Credential Manager.' },
        { icon: 'user', b: 'No account to create', t: 'no sign-in; this computer is your identity. The office even opens offline.' },
        { icon: 'send', b: 'Nothing is sent without your OK', t: 'drafts go out only after you approve them, and phone alerts carry one line, never the email itself.' },
      ],
      computer: 'Your computer',
      chips: ['The office', 'Local engine', 'Mail & tasks', 'Keychain'],
      computerNote: 'The engine fetches straight from your mailbox and Canvas. We’re not in between.',
      aiTitle: 'You choose the AI',
      ai: [
        { name: 'Local Ollama', tag: 'Stays on your PC', tone: 'ok' },
        { name: 'Your own API key', tag: 'Mail goes to that AI company', tone: 'warn' },
        { name: 'No AI for now', tag: 'Mail & homework still work', tone: 'plain' },
      ],
      cards: [
        { title: 'Where it lives', code: '%APPDATA%\\Kero Office\\', text: 'Open this folder and you’ll see all of it.' },
        { title: 'Wipe it completely', text: 'Delete that folder, then remove the Kero Office entries in Windows Credential Manager. Nothing is left.' },
        { title: 'Source code coming soon', text: 'Then you can check every line yourself and see exactly where your data goes.' },
      ],
    },
    onboarding: {
      title: 'Five minutes, and everyone’s at work',
      lead: 'Setup happens right in the office: connect something and its animal wakes up and gets to work. Skip any step and come back later.',
      steps: [
        { b: 'Choose “on this computer”', t: 'Ten animals line up to say hi.' },
        { animal: 'bee', b: 'Connect mail · Miyou starts', t: 'Step-by-step guides for Gmail, Outlook, Yahoo and iCloud, tested on the spot.' },
        { animal: 'owl', b: 'Connect school · Mobai starts', t: 'Just paste your Canvas calendar feed link.' },
        { b: 'Pick an AI, turn on alerts', t: 'Choose one of three AI options; scan a QR code for phone alerts.' },
        { b: 'Walk into the office', t: 'Connected animals are working, the rest are napping. Once the first mail is sorted, Miyou reports in.' },
      ],
    },
    styles: {
      title: 'Today’s office: a city rooftop',
      lead: 'An open office on top of a red-brick building, with a meeting room and a roof garden. Morning, dusk and night follow your own clock.',
      items: [
        { file: 'loft-morning', name: 'Morning' },
        { file: 'loft-dusk', name: 'Dusk' },
        { file: 'loft-night', name: 'Night' },
      ],
      moreTitle: 'Work somewhere new: same coworkers, more styles on the way',
      more: [
        { file: 'island', name: 'Tropical island' },
        { file: 'japan', name: 'Japanese countryside' },
        { file: 'cabin', name: 'Fireside cabin' },
        { file: 'greenhouse', name: 'Greenhouse garden' },
        { file: 'macaron', name: 'Macaron cottage' },
      ],
    },
    faq: {
      title: 'FAQ',
      items: [
        { local: true, q: 'Why does Gmail need an “app password”? Is it safe?', a: 'An app password isn’t your main Google password. It can only send and receive mail, and you can revoke it on its own in your Google account at any time. It’s kept in your computer’s keychain and never sent to us.' },
        { local: true, q: 'With my own AI key, who sees my mail?', a: 'Only the AI company you chose, to label and summarize it, under that company’s privacy policy. If that bothers you, pick local Ollama or no AI, and your mail never leaves your computer.' },
        { q: 'Why does Windows say “Unknown publisher”?', a: 'The installer isn’t signed with a paid code-signing certificate yet, so Windows can’t name the publisher. It doesn’t mean there’s a virus. Choose “More info → Run anyway”.' },
        { local: true, q: 'Can I use it on several computers, or my phone?', a: 'By default your data lives on one computer, and your phone gets alerts. To see the same office on several devices, connect your own server (advanced).' },
        { q: 'Which AI do the animals use?', a: 'Your own Claude (your own subscription). Keep Kero Engine running on your computer or NAS and the animals think with it; while it’s off, whatever you ask waits in line (up to a day) and is picked up as soon as it’s back, and the morning brief comes as a short facts-only version. The engine only answers and drafts: it never touches your files, and anything that goes out, like an email, still waits for your OK. The “how I work” notes you write for it stay on your own device.' },
        { q: 'Is there a Mac version?', a: 'Right now it’s Windows 10 / 11 only.' },
      ],
    },
    download: {
      title: 'Download',
      desktop: {
        name: 'Kero Office for desktop',
        meta: 'Windows 10 / 11',
        text: 'The office itself: lives in your tray, pops up with Ctrl + Shift + H, updates itself.',
        cta: 'Download for Windows',
        open: 'Already installed? Open Kero Office',
        note: 'If Windows says “Unknown publisher”, choose “More info → Run anyway”.',
      },
      deck: {
        name: 'KeroDeck',
        meta: 'Stream Deck plugin',
        text: 'One key per animal: its face shows its state, and a press opens its room.',
        cta: 'Download plugin',
        steps: ['Double-click KeroDeck.streamDeckPlugin to install (or update)', 'Drag the keys from the “Kero Office” category onto your Stream Deck'],
      },
      phone: {
        name: 'Phone alerts',
        meta: 'iPhone / Android',
        text: 'Open this site in your phone’s browser, sign in, “Add to Home Screen”, then turn on alerts in the office.',
        textLocal: 'After installing the desktop app, scan a QR code and anything that needs you is pushed to your phone.',
      },
    },
    footer: 'Kero Office · a one-person AI company · by Jkeroro',
  },
}
