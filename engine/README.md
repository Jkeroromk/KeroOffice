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
2. 生成一个密钥：`openssl rand -hex 32`（没有 openssl 的话，`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`）。
3. 把它加到 Vercel 项目的环境变量 `KERO_ENGINE_SECRET`（Production），然后重新部署一次。
4. 在你电脑上建 `~/.kero/engine.json`（Windows 是 `C:\Users\<你>\.kero\engine.json`）：

   ```json
   { "url": "https://你的办公室地址", "secret": "上面那串密钥" }
   ```

   可选：`"brain"`（大脑文件夹，默认 `~/KeroBrain`）、`"model"`（比如 `"sonnet"`，空着就用 Claude Code 的默认）、`"claude"`（`claude` 不在 PATH 里时写完整路径）。

5. 跑起来：`node engine/kero-engine.mjs`。Windows 上也可以双击 `engine/start-engine.cmd`。

   先试一次：`node engine/kero-engine.mjs --once`（把排着的事做完就退出）。

## 开机自动跑（Windows，可选）

按 `Win + R`，输入 `shell:startup`，把 `start-engine.cmd` 的快捷方式放进去。

## 怎么知道它在工作

- 办公室的任务框会写「🧠 某某现在用你电脑上的 Claude 想事情」，会议室顶上写「🧠 用你的 Claude」。
- 动物真的在想的时候才会坐到桌前，做完会在「动态」里留一条。
- 引擎 2 分钟没心跳就算没开：任务框写「💤 你电脑上的 Claude 没开」，事情先排着。排了一天没人领、或领了 20 分钟没回音的事算没成功，可以点「再试」。
