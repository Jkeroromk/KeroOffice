# Kero Engine：让动物用你自己的 Claude 想事情

`kero-engine.mjs` 跑在你自己的电脑上。你在任务框或会议室里交给动物的事、每天的早报，都由你电脑上的 Claude Code 来想（用你自己的 Claude 订阅），答案再贴回办公室。办公室里没有别的模型替它回答。

它关着的时候：交代的事先排着（最多一天），引擎一开就接着办；早报改发不用模型的简版（只列事实）。

它只回答问题、出主意、写草稿。它不能在你电脑上动文件、跑命令或上网（`--tools ""`），对外的事（发邮件、付款、合并）还是要你自己点头。

## 你的私人大脑（不会上传）

引擎会在你电脑上建一个文件夹（默认 `~/KeroBrain/`）：

- `me.md`：你自己写的「我是怎么做事的」。每只动物想事情之前都会先读它。写得越具体，总管越像你。
- `journal/YYYY-MM-DD.md`：每件事一条记录（谁、问了什么、怎么答的）。以后会从这里总结出你的习惯。

这个文件夹只在你电脑上，不进仓库，也不进办公室的数据库。随时可以改或删。

## 安装（一次）

1. 装好 Node 18 以上，和 Claude Code，并且登录过一次（在终端里跑 `claude` 能用就行）。
2. 登录办公室，打开 **连接我的引擎**（`/engine`，办公室侧栏里也有入口），做一把新钥匙。钥匙只显示这一次。
3. 把页面上显示的内容存成你电脑上的 `~/.kero/engine.json`（Windows 是 `C:\Users\<你>\.kero\engine.json`；Linux / NAS 上再 `chmod 600`）：

   ```json
   { "url": "https://你的办公室地址", "token": "kero_…" }
   ```

   这把钥匙只能领**你自己**的任务，别人的一样也看不到。不要发给别人，也不要提交进仓库。丢了或换了机器，就在 `/engine` 撤掉旧的，再做一把。


4. 可选：`"brain"`（大脑文件夹，默认 `~/KeroBrain`）、`"model"`（比如 `"sonnet"`，空着就用 Claude Code 的默认）、`"claude"`（`claude` 不在 PATH 里时写完整路径）。

5. 跑起来：`node engine/kero-engine.mjs`。Windows 上也可以双击 `engine/start-engine.cmd`。

   先试一次：`node engine/kero-engine.mjs --check`（问 Claude 一句话、连一下办公室，看都通不通），再 `node engine/kero-engine.mjs --once`（把排着的事做完就退出）。

## 装在 NAS 上（Docker，常开）

NAS 一直开着，引擎放在上面最省心：电脑关了动物也照常干活。GitHub 每次 `engine/` 有改动都会自动做好镜像 `ghcr.io/<你的 GitHub 名>/kero-engine`（`.github/workflows/engine-image.yml`），NAS 上只需要三样东西：`docker-compose.yml`、`secrets/` 和大脑文件夹。

1. **在你电脑上**做一个 Claude 长期令牌：终端里跑 `claude setup-token`，按提示登录，它会打出一串 `sk-ant-oat…`（有效期约一年，用的是你自己的 Claude 订阅）。这串令牌等于你的 Claude 账号，只存进下一步的文件，别发给别人。
2. 办公室打开 **连接我的引擎**（`/engine`）做一把引擎钥匙（`kero_…`）。
3. 在 NAS 上建一个文件夹（比如 `docker/kero-engine/`），放进：
   - `engine/docker-compose.example.yml` 复制成 `docker-compose.yml`，填上镜像里的 GitHub 名（小写）、`KERO_URL`（办公室地址）和大脑文件夹的路径（建议放在一个共享文件夹里，这样你在电脑上就能直接改 `me.md`）。
   - `secrets/kero_engine_token.txt`：第 2 步的 `kero_…`。
   - `secrets/claude_oauth_token.txt`：第 1 步的 `sk-ant-oat…`。
   - 能用 SSH 的话再 `chmod 600 secrets/*`。
4. 先试一次：`docker compose run --rm kero-engine --check`。看到「✓ Claude 能用了」和「✓ 办公室也连上了」就对了。
5. 正式跑：`docker compose up -d`（或者在 NAS 的 Docker 应用里把这个文件夹建成一个项目）。办公室任务框里的 💤 两分钟内会变成 🧠。

**更新**：在 NAS 的 Docker 应用里重新部署这个项目（或 `docker compose up -d`），会拉最新镜像。

**它坏了怎么看出来**：镜像带健康检查。办公室三分钟没回应、或者 Claude 上一次没跑通（比如令牌过期），容器就会显示 unhealthy。`docker compose logs -f` 能看到原因。令牌一年后过期，到时重跑第 1 步换掉 `claude_oauth_token.txt` 再重启就好。

**第一次要做一件事**：GitHub → Packages → kero-engine → Package settings → 把可见性改成 Public，NAS 才能不登录就拉镜像。镜像里只有代码，没有任何钥匙。

容器不开任何端口，只往外连办公室和 Claude。和在电脑上一样，它跑 Claude 时不带任何工具，动不了 NAS 上的文件，只会写大脑文件夹。

## 豆豆 = 家里的 Luna（可选）

豆豆就是家里的管家 Luna。接上以后，交给豆豆的事不再给 Claude，而是转给 Home Assistant 里的 Luna（`/api/conversation/process`，默认 `conversation.luna`）：同一个人设、同一个本地模型，能直接开关灯、看温度。她的大脑（电脑上的模型）没开时，HA 自带的指令（`conversation.home_assistant`）照样能办「关灯」这种事。转过去的只有任务那一句话，不带邮件。

1. HA → 左下角个人资料 → 安全 → 长期访问令牌 → 新建，起名 `Kero Engine`。
2. 电脑上：在 `~/.kero/engine.json` 里加 `"ha_url": "http://<HA 地址>:8123"`、`"ha_token": "<刚才的令牌>"`。可选 `"ha_agent"`（默认 `conversation.luna`）、`"ha_fallback"`、`"ha_language"`（默认 `zh-CN`）。
   NAS 上：`docker-compose.yml` 里打开 `KERO_HA_URL`，令牌存进 `secrets/ha_token.txt`，再打开 `ha_token` 那两处。
3. `--check` 会先问 Luna 一句话。豆豆任务框里的回答会标「Luna · 家里」。

同一天里的话会接着聊（「开桌灯」之后说「再暗一点」也懂）。

## 开机自动跑（Windows，可选）

按 `Win + R`，输入 `shell:startup`，把 `start-engine.cmd` 的快捷方式放进去。

## 怎么知道它在工作

- 办公室的任务框会写「🧠 某某现在用你电脑上的 Claude 想事情」，会议室顶上写「🧠 用你的 Claude」。
- 动物真的在想的时候才会坐到桌前，做完会在「动态」里留一条。
- 引擎 2 分钟没心跳就算没开：任务框写「💤 你电脑上的 Claude 没开」，事情先排着。排了一天没人领、或领了 20 分钟没回音的事算没成功，可以点「再试」。
