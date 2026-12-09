<p align="center">
  <img src="docs/readme/hero.jpg" alt="Kero Office 的十位同事和屋顶办公室" width="720" />
</p>

<h1 align="center">Kero Office</h1>

<p align="center">
  <b>一个人的 AI 小办公室。</b><br />
  十只小动物替你看邮件、盯作业、管项目，<br />
  在一个暖暖的 3D 屋顶办公室里干活，有事才叫你。
</p>

<p align="center">
  <a href="README.md">English</a> · <b>中文</b>
</p>

---

## 认识一下同事们

| | 谁 | 房间 | 现在能做的 |
| :---: | --- | --- | --- |
| <img src="docs/readme/bee-idle.png" width="64" /> | **蜜柚** · 小蜜蜂 | 收件台 | 同步 Gmail、Yahoo 和自己域名的邮箱，AI 打标签、写摘要，起草回复（你批准才发），清理订阅 |
| <img src="docs/readme/fox-idle.png" width="64" /> | **小橘** · 狐狸 | 总管 | 主持会议室，写每日早报，只把要你拍板的事推给你 |
| <img src="docs/readme/hedgehog-idle.png" width="64" /> | **球球** · 刺猬 | 值班运维 | 盯着邮件同步和服务器心跳，停了就喊 |
| <img src="docs/readme/owl-idle.png" width="64" /> | **墨白** · 猫头鹰 | 学校 | 读 Canvas 的作业和测验截止时间（只读），24 小时内到期会提醒你 |
| <img src="docs/readme/beaver-idle.png" width="64" /> | **阿木** · 河狸 | 项目 | 家里 NAS 上的 Claude Code；夜间 PR / CI 汇总和 repo 健康在路上 |
| <img src="docs/readme/panda-idle.png" width="64" /> | **团子** · 熊猫 | 美术 | 办公室的概念图、图标和场景 |
| <img src="docs/readme/penguin-idle.png" width="64" /> | **波波** · 企鹅 | 接单 | 每天找接单线索，挑出值得跟进的 |
| <img src="docs/readme/bichon-idle.png" width="64" /> | **豆豆** · 比熊 | 家 | 整理家里相关的邮件；Home Assistant 和 NAS 巡检在路上 |
| <img src="docs/readme/frog-idle.png" width="64" /> | **青柠** · 青蛙 | 你的产品 | 整理用户来信和 App 审核邮件；崩溃和收入监控在路上 |
| <img src="docs/readme/squirrel-idle.png" width="64" /> | **栗子** · 松鼠 | 钱和车 | 接蜜柚分好的缴费和预约邮件：进日程、到期前提醒；车保养在路上 |

每只动物都能接你用一句话交代的小任务。现在它们只能**读**（你的邮件、你的截止时间），不会自己动手，用的是你自己选的 AI 模型。

豆豆是作者家里真的比熊，算是 Kero Office 的水印。🐶

## <img src="docs/readme/bee-done.png" width="36" align="top" /> 下载

- **桌面版（Windows）**：[Releases](../../releases/latest) 里的 `Kero Office_x.y.z_x64-setup.exe`。安装包暂时没有代码签名，Windows 提示「未知发布者」时点「更多信息 → 仍要运行」。
- **Claude Code 插件**：你自己的 Claude Code 一干活，动物就跟着动。读写文件、跑命令、派子代理、等你批准都会实时显示，不花模型 token。`/plugin install kero-office --marketplace jkeroromk/kerooffice`，再配上动态钥匙。详见 [`claude-plugin/README.md`](claude-plugin/README.md)。
- **KeroDeck（Stream Deck 插件）**：在你的 Kero Office 网站首页下载，或者用 `deck/` 自己打包。一只动物一个键，表情就是它现在的状态。详见 [`deck/README.md`](deck/README.md)。
- **手机**：用手机浏览器打开你的 Kero Office，「添加到主屏幕」，再在办公室里打开推送。

## <img src="docs/readme/beaver-working.png" width="36" align="top" /> 自己部署

现在的 Kero Office 是一套**自托管**服务：所有数据都在你自己的账号里，别人看不到你的邮件。

```
桌面版 / 手机 ──▶ Next.js（Vercel）──▶ Postgres（Neon）
                       ▲     ▲
   NAS 上的 mail-sync ─┘     └─ Cloudflare Workers（mail-inbound 收自己域名的信，mail-relay 心跳和告警）
```

| 部分 | 目录 | 跑在哪里 |
| --- | --- | --- |
| 办公室 + 收件箱 + API | `app/`、`lib/`、`components/` | Vercel（Next.js 16、Clerk 登录、Prisma 7 + Postgres） |
| 邮件同步 | `services/mail-sync/` | 你的 NAS 或任意 Docker 主机（只出不进，不开端口） |
| 自己域名的邮件、告警 | `workers/` | Cloudflare Workers |
| 桌面壳 | `desktop/` | Tauri 2 |
| Stream Deck 插件 | `deck/` | Stream Deck 自带的 Node.js |

**步骤**

1. **网站**：fork 或 clone 这个 repo，在 Vercel 新建项目，按 [`.env.example`](.env.example) 填环境变量：数据库、Clerk、`ALLOWED_USER_ID`（只有这个用户能登录，单人使用），以及可选的 `OWNER_NAME` / `OWNER_ABOUT`，让 AI 知道它在替谁干活。然后在 Clerk 后台**关掉公开注册**。
2. **邮件同步**：照 [`services/mail-sync/README.md`](services/mail-sync/README.md)，把 `docker-compose.example.yml` 复制成 `docker-compose.yml`，填上你的地址，在 NAS 上 `docker compose up -d`。邮箱用应用专用密码。
3. **Cloudflare Workers**（可选，自己的域名收信才需要）：在 GitHub repo 的 Actions secrets 里填 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`KERO_OFFICE_URL`、`ALERT_FROM`、`ALERT_TO`、`BACKUP_TO`、`RELAY_KV_ID`，推到 `main` 就会自动部署（`.github/workflows/workers-deploy.yml`）。
4. **Kero Engine**：动物们用你自己的 Claude 想事情，靠一台常开的电脑或 NAS 上的 Kero Engine。照 [`engine/README.md`](engine/README.md) 装（NAS 上用 Docker，电脑上 `node engine/kero-engine.mjs`）。没开的时候，交代的事先排着，早报只发事实简版。
5. **桌面版**：第一次启动时填你的 Kero Office 地址。

本地开发：`cp .env.example .env.local`，填好后 `npm install && npx prisma db push && npm run dev`。

## <img src="docs/readme/owl-working.png" width="36" align="top" /> 接下来

- **本地优先的桌面版**：界面和 3D 模型打包进 app，邮件、作业数据存在你自己电脑上（SQLite，密码放系统钥匙串），不需要任何服务器。
- **Onboarding**：第一次打开时，小动物们带你连邮箱、学校和 AI（在你电脑上跑的免费开源模型，或者你自己的 API key）。连好哪一样，对应的动物就开始上班。
- **iOS app**：手机推送提醒，从你的电脑到手机全程端到端加密。

## <img src="docs/readme/frog-waiting.png" width="36" align="top" /> 安全

- 所有 API 都要登录，或者带 HMAC 签名（每台机器一把 secret，每个签名请求只能用一次）。
- 邮件正文在沙盒 iframe 里显示；外部图片走 Kero Office 自己的代理，并检查每个域名真正解析到的地址，挡住所有内网地址。
- AI 只能读和写草稿，不能发信：回复要你点批准才发出去；邮件里试图指挥 AI 的内容会被标出来。
- 个人信息不写进代码：都在环境变量、Actions secrets 和你自己机器上的本地文件里。

发现漏洞请看 [`SECURITY.md`](SECURITY.md)，不要直接开公开 issue。

## <img src="docs/readme/squirrel-done.png" width="36" align="top" /> 许可证

[AGPL-3.0](LICENSE)：可以免费用、改、自己部署；改过的版本拿去对外提供服务或再发布，必须同样开源并保留署名。

3D 家具来自 [KayKit](public/live/furniture/LICENSE-KayKit.txt)（CC0）。

<p align="center">
  <img src="docs/readme/team-done.png" alt="大家都很开心" width="640" /><br />
  <sub>Jason 和十个小同事认真做的。</sub>
</p>
