# Kero Office · Claude Code 插件

装上以后，你在任何地方跑的 Claude Code（电脑、NAS、云端）一干活，办公室里对应的动物就跟着动：

| Claude Code 在做什么 | 办公室里 |
| --- | --- |
| 你发了一句话 | 动物坐下开工 |
| 读文件、改文件、跑命令 | 动态里一行「改 data.ts」「跑 npm」（同一个 agent 最多 30 秒一行） |
| 命令或工具失败 | 动态里一行红色「跑 npm 失败（Exit code 1）」 |
| 派出子代理 | 子代理去它自己的房间开工，做完起身 |
| 等你批准或回答 | 房间亮「等你」 |
| 这一轮做完 | 动物起身 |

插件只往你的办公室发事件，不调模型，不花 token。它不会发你的提示词、文件内容或完整路径（只发文件名），命令也只发第一个词。

## 装

1. 打开你的 Kero Office 的 `/engine`，点「＋ 做一把项目同步钥匙」，记下给你的两行 `KERO_URL` 和 `KERO_EVENTS_TOKEN`。这把钥匙只能报动态，丢了到 `/engine` 撤掉就行。
2. 在要用的电脑上建 `~/.kero/hooks.json`（Windows 是 `C:\Users\你\.kero\hooks.json`）：
   ```json
   { "url": "https://你的办公室地址", "token": "keroev_…" }
   ```
   这台电脑已经跑着 Kero Engine 的话可以跳过这一步，插件会直接用 `~/.kero/engine.json`。也可以不用文件，改设环境变量 `KERO_URL` 和 `KERO_EVENTS_TOKEN`。
3. 在终端里跑：
   ```bash
   claude plugin marketplace add Jkeroromk/KeroOffice
   claude plugin install kero-office@kero-office
   ```
4. 重开 Claude Code，随便让它做点事，看办公室里的动物有没有动。

## 云端线程（claude.ai 项目）

办公室里点 ⚙️ 设置 → 连接 Claude → claude.ai 项目线程，照着点就行。每个线程会用它在 claude.ai 里的项目名和标题显示。哪个项目归哪只动物，在设置的「项目归谁」里选。线程每做完一轮会报给豆豆；线程关掉或者一小时没动静，动物就会起身。

## 问 Luna（豆豆）进度

Home Assistant 用 REST 传感器或 `rest_command` 读 `GET <office>/api/home/progress?key=kerohome_…`（家用钥匙，在课表那里做）。返回的 `speech` 可以直接念，`threads` 里每个线程一项，带 project、thread、负责的动物和状态（working、waiting、error、done）。

## 哪只动物（电脑上）

默认都算「项目」房间（`dev`，阿木）。想让某个文件夹或某种子代理去别的房间，就在 `hooks.json` 里加：

```json
{
  "url": "https://…",
  "token": "keroev_…",
  "team": "dev",
  "projects": { "KeroLock": "lock", "jkeroro-studio": "art" },
  "agents": { "qa": "ops", "designer": "art" }
}
```

- `projects`：按文件夹名（不分大小写）选房间。
- `agents`：按子代理的名字选房间，比如 `.claude/agents/qa.md` 里 `name: qa` 的那个。
- 房间：`mail` `boss` `ops` `dev` `school` `home` `lock` `money` `art` `biz`。

## 云端（claude.ai 上的 Claude Code）

这个插件先管你自己电脑和 NAS 上的 Claude Code。云端会话还是用项目说明里手动报事件的那一段，以后再换成插件。

## 不想要了

```bash
claude plugin uninstall kero-office@kero-office
```
