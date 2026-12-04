# Kero Office Desktop

Tauri 2 桌面壳：一个原生窗口，直接打开你自己的 Kero Office（第一次启动时填服务器地址）。界面就是线上网页，Kero Office 一部署就自动是最新的，不用重装。

窗口之外：

- 系统托盘常驻，关窗口只是隐藏到托盘，从托盘菜单退出
- 全局快捷键 `Ctrl+Shift+H` 呼出 / 隐藏
- 单实例：再次打开只会把已有窗口调到前面
- `kerooffice://live?team=mail` 链接直接打开某只动物（Stream Deck 的 KeroDeck 键用它；安装时自动注册）
- 连不上时显示重试页；托盘菜单可以改服务器地址（本地开发填 `http://localhost:3000`）

## 安装

GitHub → Releases → 最新的 `Kero Office vX.Y.Z` → 下载 `Kero Office_X.Y.Z_x64-setup.exe` 双击安装。
没有付费代码签名证书，第一次安装时 Windows SmartScreen 会提示"未知发布者"，点"更多信息 → 仍要运行"。

## 发新版（只有桌面壳本身改了才需要）

1. 改 `desktop/package.json` 的 `version`，提交
2. GitHub → Actions → desktop-release → Run workflow（或推一个 `desktop-vX.Y.Z` tag）

## 本地开发

```bash
npm run dev                 # 仓库根目录：跑 Kero Office
cd desktop && npm install && npm run dev
```
