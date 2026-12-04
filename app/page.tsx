import type { Metadata } from 'next'
import { KeroMark } from '@/components/mail/Chrome'
import desktopPkg from '@/desktop/package.json'
import deckManifest from '@/deck/com.kero.deck.sdPlugin/manifest.json'
import './site.css'

// The official site. In a computer's browser this is all of Kero Office: the office itself lives in
// the desktop app and on the phone (middleware.ts sends those straight to /live).

export const metadata: Metadata = {
  title: 'Kero Office · 下载',
  description: 'Kero Office：六只小动物替你看邮件、盯作业、管项目。Windows 桌面版、Stream Deck 插件和手机版。',
}

// Where the Windows installer lives (GitHub Releases of the desktop shell).
const DESKTOP_URL = process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL || 'https://github.com/Jkeroromk/KeroOffice/releases/latest'
const DECK_URL = '/downloads/KeroDeck.streamDeckPlugin'
const deckVersion = deckManifest.Version.replace(/\.0$/, '')

export default function Site() {
  return (
    <main className="ks">
      <div className="ks-sky" aria-hidden="true" />

      <header className="ks-top">
        <a className="ks-brand" href="/">
          <KeroMark size={34} />
          <span>Kero Office</span>
        </a>
        <nav>
          <a href="#download">下载</a>
          <a className="ks-quiet" href="/live?client=web" title="在浏览器里打开办公室（需要登录）">网页里打开</a>
        </nav>
      </header>

      <section className="ks-hero">
        <div>
          <h1>你的小动物办公室</h1>
          <p>
            蜜柚看邮件，墨白盯作业，阿木管项目和家里的 Claude Code……六个小同事各管一摊，有事才叫你。
            Kero Office 是一个桌面 app，手机上收提醒，Stream Deck 上一眼看完谁在忙。
          </p>
          <div className="ks-cta">
            <a className="ks-btn" href="#download">下载桌面版</a>
            <a className="ks-btn ghost" href="kerooffice://live">已经装好了？打开 Kero Office</a>
          </div>
        </div>
        <img className="ks-art" src="/live/lineup.webp" alt="Kero Office 的六位同事" width={1200} height={800} />
      </section>

      <section className="ks-downloads" id="download">
        <h2>下载</h2>
        <div className="ks-cards">
          <article className="ks-card">
            <div className="ks-card-head">
              <b>Kero Office 桌面版</b>
              <span>Windows 10 / 11 · v{desktopPkg.version}</span>
            </div>
            <p>办公室本体：托盘常驻，<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> 随时呼出，界面跟着线上自动更新，不用重装。</p>
            <a className="ks-btn" href={DESKTOP_URL}>下载 Windows 版</a>
            <small>安装包没有付费代码签名：Windows 提示「未知发布者」时，点「更多信息 → 仍要运行」。</small>
          </article>

          <article className="ks-card">
            <div className="ks-card-head">
              <b>KeroDeck</b>
              <span>Stream Deck 插件 · v{deckVersion}</span>
            </div>
            <p>一只动物一个键：表情就是它现在的状态，按一下在桌面版里打开它的房间；还有 runner 进度和办公室天气。</p>
            <a className="ks-btn" href={DECK_URL} download>
              下载插件
            </a>
            <ol>
              <li>双击 <code>KeroDeck.streamDeckPlugin</code> 安装（已装过会直接更新）</li>
              <li>在 Stream Deck 里把「Kero Office」分类下的键拖上去</li>
              <li>
                在 <code>%LOCALAPPDATA%\KeroBridge\office.json</code> 填上办公室地址和 <code>KERO_DECK_SECRET</code>
              </li>
            </ol>
          </article>

          <article className="ks-card">
            <div className="ks-card-head">
              <b>手机</b>
              <span>iPhone / Android</span>
            </div>
            <p>用手机浏览器打开这个网址并登录，「添加到主屏幕」，再在办公室里打开推送：早报和要你处理的事会推到手机上。</p>
          </article>
        </div>
      </section>

      <footer className="ks-foot">Kero Office · 一个人的 AI 小公司</footer>
    </main>
  )
}
