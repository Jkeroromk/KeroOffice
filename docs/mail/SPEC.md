# Kero Office mail — 统一收件箱 + Muse + 运维 agent

> 状态：设计稿（2026-11-16）。只给 Jason 一个人用，不对外开放。

## 目标

- Gmail、Yahoo Mail、support@example.com（以后还有 social@、hello@）都在 Kero Office 里的一个收件箱看。
- Muse 负责分类、摘要、起草回复，并触发少数自动动作（Apple 拒审推送、用户 bug 开 Lock 的 GitHub issue）。
- 分类规则和自动化按 Jason 自己的习惯定制。

## 不做的事

- **不替代原邮箱。** Gmail、Yahoo 的原件一直留在原处，Kero Office 只是上面的整理层。Kero Office 挂了，最坏退回到现在的状态。
- 不做多用户，不对外开放。
- AI 不会在没有批准的情况下发信，白名单模板除外。

## 架构

```
Gmail ──IMAP──┐
              ├─▶ mail-sync（NAS 上的 Docker，IMAP IDLE）──HTTPS 推送──▶ Kero Office API ──▶ Postgres / R2
Yahoo ──IMAP──┘                                                         │
support@ ──▶ Cloudflare Email Routing ──▶ mail-inbound Worker ──HTTPS──▶┘ （Kero Office 收不进时才转 Gmail 兜底）
                                                                        │
                              Muse：分类 · 摘要 · 起草 ◀─────────────────┤
                                         │                              ▼
                              自动动作（白名单）               Kero Office mail 界面（web / PWA / 桌面）
                                                                        │ 你批准
                                                                        ▼
                                              发信：Gmail/Yahoo SMTP · Cloudflare Email Sending
```

运维层（心跳和轮询都走 `workers/mail-relay`，不碰数据库，Neon 没事时可以休眠）：

```
mail-sync ──每 5 分钟心跳 / 每 10 秒问「有活吗」──▶ mail-relay（Cloudflare KV + cron，在 NAS 外）
                                                        │ 心跳停了 / 认证失败
                                                        ├─▶ 手机推送
                                                        └─▶ 运维 agent（开源 LLM，只读日志）
                                                               ├─ 直接执行：重启容器、重跑同步、暂停所有发信
                                                               └─ 等你批准：换密码、改 DNS、删除
```

### 组件

| 组件 | 跑在哪 | 职责 |
|---|---|---|
| `mail-sync/` | NAS（UGREEN DXP4800 Plus）Docker | 用 imapflow 连 Gmail / Yahoo，IDLE 收新信，解析后推到 Kero Office API；每分钟发心跳。**只出站，NAS 不开入站端口。** |
| `workers/mail-inbound/` | Cloudflare Email Worker | 接 example.com 的邮件：推到 Kero Office API；Kero Office 收不进时才转发到 Gmail 兜底（R2 存原文可选）。 |
| `workers/mail-relay/` | Cloudflare Worker + KV + cron | 收心跳；告诉 mail-sync Kero Office 有没有排队的操作（只有你在 Kero Office 里操作过才去叫醒数据库）；每 5 分钟检查心跳，停了就发邮件提醒你，恢复了再发一封。 |
| Kero Office API `app/api/mail/*` | Vercel | `ingest`（接收推送，HMAC 签名校验）、`messages`、`threads`、`drafts`、`send`。 |
| Muse | Meta Model API（`META_API_KEY`，`lib/mail/muse.ts`，muse-spark-1.3） | 分类、摘要（已上线）；起草在第 3 阶段。只写标签、摘要和重要度，没有任何工具。 |
| 运维 agent | NAS 上的 Ollama 小模型；兜底用 Fireworks 上的开源模型 | 读 `mail-sync` 日志和心跳，解释原因、给修复建议，执行白名单操作。 |
| 界面 | Kero Office web（Next.js）+ PWA；桌面版 Tauri | 统一收件箱、按标签分栏、草稿审批、推送。 |

## 数据模型（Prisma，加在现有 schema 后面）

```prisma
model MailAccount {
  id           String   @id @default(cuid())
  userId       String                        // Clerk user ID
  kind         String                        // gmail | yahoo | cloudflare
  address      String   @unique
  lastSyncedAt DateTime?
  lastError    String?
  sendEnabled  Boolean  @default(false)
  createdAt    DateTime @default(now())
  messages     MailMessage[]
}

model MailMessage {
  id          String   @id @default(cuid())
  accountId   String
  account     MailAccount @relation(fields: [accountId], references: [id], onDelete: Cascade)
  messageId   String                          // RFC 5322 Message-ID
  threadKey   String                          // 由 References / In-Reply-To 算出
  fromAddr    String
  toAddrs     String[]
  subject     String
  snippet     String
  bodyText    String?  @db.Text
  rawKey      String?                         // R2 上原文的 key
  receivedAt  DateTime
  labels      String[]                        // Muse 打的标签 + 手动标签
  summary     String?  @db.Text
  importance  Int      @default(0)            // 0 普通 / 1 重要 / 2 马上推送
  readAt      DateTime?
  drafts      MailDraft[]
  @@unique([accountId, messageId])
  @@index([threadKey])
  @@index([receivedAt])
}

model MailDraft {
  id         String   @id @default(cuid())
  messageId  String
  message    MailMessage @relation(fields: [messageId], references: [id], onDelete: Cascade)
  body       String   @db.Text
  author     String                           // muse | jason
  status     String   @default("draft")       // draft | approved | sent | discarded
  approvedAt DateTime?
  sentAt     DateTime?
  createdAt  DateTime @default(now())
}

model AgentAction {
  id        String   @id @default(cuid())
  agent     String                            // muse | ops
  action    String                            // label | draft | open_issue | push | restart_sync | pause_send ...
  target    String?
  detail    String?  @db.Text
  approved  Boolean?                          // null = 不需要批准的动作
  createdAt DateTime @default(now())
}

model Heartbeat {
  source    String   @id                      // mail-sync | mail-inbound
  at        DateTime
  detail    String?
}
```

## 安全模型

安全靠写死的规则，不靠 LLM 判断。

1. **身份**：Kero Office 只允许 Jason 的 Clerk 账号（`ALLOWED_USER_ID`），开 passkey / MFA。
2. **网络**：NAS 不开入站端口，`mail-sync` 只往外推。Kero Office 的管理入口可以走 Cloudflare Tunnel + Access。
3. **推送认证**：`/api/mail/ingest` 只接受带 HMAC-SHA256 签名、时间戳在 5 分钟以内的请求，`mail-sync` 和 `mail-inbound` 各用一把密钥。
4. **密钥**：每个邮箱的 app password 单独存放（NAS 上的 Docker secret，不进 Postgres、不进 git），可以单独作废。
5. **邮件是不可信输入**：邮件正文只进 Muse 的上下文，永远不会被当成指令执行。Muse 的工具只有「写标签」和「写草稿」。
6. **发信**：默认每封都要批准。白名单模板（比如「已收到你的反馈」）要在代码里写死，而且只能发往 support@ 的收件人。
7. **运维 agent**：只看日志和心跳，不读邮件正文；日志里不记录正文。唯一能自己做的防御动作是「暂停所有发信」。
8. **审计**：每个 agent 的每个动作写一条 `AgentAction`。
9. **仓库**：这个 repo 目前是 public。代码可以公开，但密钥、`.env`、邮件样本绝不能提交。建议把 repo 改成 private。

## 手机端

- **先做 PWA**：Kero Office 本来就是 Next.js，加 manifest 和 service worker，iPhone 上「添加到主屏幕」后就能收 Web Push（iOS 16.4+）。不经过 Apple，不会过期。
- **需要原生能力时再上 TestFlight**：只用 internal testing（最多 100 个 App Store Connect 用户，不需要审核），不上架。TestFlight build 90 天过期，所以加一个 GitHub Actions 定时任务每 60 天自动重新打包上传。2026 年 Apple 论坛有 build 提前过期的报告，所以 PWA 一直留着当后备。

## 分阶段

| 阶段 | 内容 | 验收标准 |
|---|---|---|
| 0 | Cloudflare Email Routing 开起来：support@、social@ 先转发到 Gmail | 从外部发信到 support@，Gmail 能收到 |
| 1 | Prisma 模型、`/api/mail/ingest`、`mail-sync`（Gmail + Yahoo，全部历史 + 双向同步）、`mail-inbound` Worker、Mail 界面 | 三个来源的新邮件 1 分钟内出现在 Kero Office；在 Kero Office 里已读 / 加星 / 删除会同步回原邮箱 |
| 2 | Muse 分类 + 摘要 + 每日摘要；重要邮件推送（PWA） | Apple 审核邮件 1 分钟内推送到手机 |
| 3 | 草稿 + 批准后发送（SMTP、Cloudflare Email Sending） | 能用 support@ 的身份回信，不进对方垃圾箱 |
| 4 | 运维层：心跳 Worker、运维 agent、白名单操作 | 停掉 `mail-sync` 后 5 分钟内收到推送，agent 给出原因 |
| 5 | 自动化规则：bug 开 issue、自定义分栏 | 用户报 bug 的邮件自动生成 Lock repo 的 issue 草稿 |

## 推送（已实现，2026-11）

- `lib/push.ts`：VAPID（RFC 8292）+ aes128gcm（RFC 8291），只用 Node 自带的 crypto，不加依赖。`public/sw.js` 只管推送，不做离线缓存。
- 开启：侧栏或手机顶栏的铃铛。iPhone 要先「添加到主屏幕」，从主屏幕打开才有推送（iOS 16.4+）。开启后铃铛变色，再点一下发测试推送。
- 什么会推：Muse 判成 importance 2，或标成「Apple 审核」，且是 24 小时内收到的收件箱邮件。每封只推一次（`MailMessage.pushedAt`）；同一批超过 3 封合并成一条。点通知打开 `/mail?m=<id>`。
- NAS agent（Kero OS 的 `agent-runner`）：`POST /api/push/notify { agent, title, body, url?, tag? }`，用 `AGENT_RUNNER_SECRET` 按 `x-kero-source: agent-runner` 签名，跟 mail 的密钥分开。每小时最多 20 条。
- 每次推送记一条 `AgentAction`（action = push）。推送服务回 404 / 410 的设备自动删除。
- 配置：`node scripts/vapid-keys.mjs` 生成 `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`，填进 Vercel。

## 文件夹、星标、垃圾箱

- 固定文件夹：收件箱、星标、已发送、草稿、垃圾箱。下面是 Muse 分类（需要处理、Apple 审核、Lock 用户、学校、开发、验证码、账单、购物与推广、个人）。
- **全部历史**：Gmail、Yahoo 从第一封到现在全部收进 Kero Office，包括收件箱、已发送、垃圾邮件。最近 365 天（`BODY_DAYS`）的邮件带正文；更早的只存邮件头，打开时再从原邮箱取正文（`MailCommand` 的 `fetch_body`）。附件不下载，数据库保持小。
- **双向同步**：在 Gmail / Yahoo 里已读、加星，Kero Office 里跟着变；在 Kero Office 里已读、加星、删除（移到原邮箱的垃圾箱）、归档，`mail-sync` 写回原邮箱。NAS 没有入站端口，所以 Kero Office 把这些改动排进 `MailCommand`，`mail-sync` 每 10 秒拉一次执行。
- support@ 的邮件没有 IMAP 原件，星标和删除只在 Kero Office 里。

## 订阅与退订

「购物与推广」里有一个订阅管理页：按发件人汇总每月封数、最近一次打开，Muse 把 90 天没打开过的发件人标成建议退订，可以一键全部退订。

- **只用邮件头里的标准退订方式**：`List-Unsubscribe-Post: List-Unsubscribe=One-Click`（RFC 8058）时，由 Kero Office 后端对 `List-Unsubscribe` 里的 https 地址发一个 POST；只有 `mailto:` 时，第 3 阶段接上发信后从对应邮箱发一封退订邮件。
- **从不点邮件正文里的链接**，也不对 `List-Unsubscribe` 里的地址发 GET（GET 可能是追踪链接，还会告诉对方这个地址有人在看）。
- 没有退订方式的发件人：加一条规则，以后自动进垃圾箱。
- 每次退订记一条 `AgentAction`。「全部退订」也要你点一下才执行，Muse 只给建议。

## 桌面端（Tauri，跟 KillCam 一样）

- `desktop/` 已经是 Tauri 外壳：托盘、全局快捷键 Ctrl+Shift+H、关窗进托盘、自动更新。界面本身是 Vercel 上的网页，所以前端改动一部署就生效，不用重新打包；只有外壳本身（Rust 部分）改了才要发新版本。
- 问题：repo 改成 private 以后，GitHub Releases 的下载地址要登录才能访问，`latest.json` 自动更新会失效。现在 `tauri.conf.json` 的 updater `pubkey` 也还是占位符，所以还没真正启用过。
- 做法：新建一个只放安装包的 public repo `Jkeroromk/kero-office-releases`，`desktop-release.yml` 用 tauri-action 的 `owner` / `repo` 参数把 release 发到那里（需要一个只对它有 contents 写权限的 fine-grained token），updater endpoint 改成 `https://github.com/Jkeroromk/kero-office-releases/releases/latest/download/latest.json`。源码仍然 private。
- 生成 updater 签名密钥（`npx tauri signer generate`），公钥填进 `tauri.conf.json`，私钥放 repo secrets。安装包没有代码签名证书时 Windows 会提示 SmartScreen，自己用可以接受。

## 待定

- Muse 的分类标签表（先从「Apple 审核 / Lock 用户 / 学校 / 验证码 / 账单 / 推广 / 个人」开始）。
- 运维 agent 的模型：NAS 只有 CPU，先测一个 3B–8B 的量化模型够不够用。
- 附件大小上限和保留时间。
