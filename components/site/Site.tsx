import { KeroMark } from '@/components/mail/Chrome'
import desktopPkg from '@/desktop/package.json'
import deckManifest from '@/deck/com.kero.deck.sdPlugin/manifest.json'
import { SITE_COPY, type Lang } from '@/lib/site/copy'

// The official site, one page per language (app/page.tsx, app/en/page.tsx). Styles: app/site.css.
// Art: public/site (styles = office scenes, emotes = one frame of each animal's emote sheet).

// Where the Windows installer lives (GitHub Releases of the desktop shell).
const DESKTOP_URL = process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL || 'https://github.com/Jkeroromk/KeroOffice/releases/latest'
const DECK_URL = '/downloads/KeroDeck.streamDeckPlugin'
const deckVersion = deckManifest.Version.replace(/\.0$/, '')

/** The local-first desktop app (engine, SQLite and keychain on the user's PC). Until it ships, the
 *  page says nothing about where data lives, so it never promises what the app does not do yet. */
const LOCAL_FIRST = process.env.NEXT_PUBLIC_SITE_LOCAL_FIRST === '1'

const emote = (name: string) => `/site/emotes/${name}.webp`
const idle = (animal: string) => emote(`${animal}-idle`)

const ICON_PATHS: Record<string, string> = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1-4 4-6 8-6s7 2 8 6',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  screen: 'M3 4h18v12H3zM8 20h8M12 16v4',
}

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}

export default function Site({ lang }: { lang: Lang }) {
  const t = SITE_COPY[lang]
  const badges = t.hero.badges.filter((b) => LOCAL_FIRST || !b.local)
  const faq = t.faq.items.filter((f) => LOCAL_FIRST || !f.local)

  return (
    <main className="ks" lang={lang === 'zh' ? 'zh-CN' : 'en'}>
      <div className="ks-sky" aria-hidden="true" />

      <header className="ks-top">
        <a className="ks-brand ks-card" href={lang === 'zh' ? '/' : '/en'}>
          <KeroMark size={34} />
          <span>Kero Office</span>
        </a>
        <nav className="ks-nav ks-card" aria-label={t.nav.label}>
          <a href="#team">{t.nav.team}</a>
          <a href="#news">{t.nav.news}</a>
          {LOCAL_FIRST && <a href="#local">{t.nav.local}</a>}
          <a href="#styles">{t.nav.styles}</a>
          <a href="#faq">{t.nav.faq}</a>
          <a href="#download">{t.nav.download}</a>
        </nav>
        <div className="ks-lang ks-card" role="group" aria-label={t.lang.label}>
          {lang === 'zh' ? <span aria-current="true">中文</span> : <a href="/" hrefLang="zh">中文</a>}
          {lang === 'en' ? <span aria-current="true">EN</span> : <a href="/en" hrefLang="en">EN</a>}
        </div>
      </header>

      <section className="ks-hero">
        <div className="ks-hero-text">
          <span className="ks-eyebrow ks-card">{t.hero.eyebrow}</span>
          <h1>{t.hero.title}</h1>
          <p>{t.hero.lead}</p>
          <div className="ks-cta">
            <a className="ks-btn" href="#download">{t.hero.download}</a>
            <a className="ks-btn ghost" href="#team">{t.hero.meet}</a>
          </div>
          <p className="ks-hint">
            {t.hero.hint}
            <a href="#faq">{t.hero.why}</a>
          </p>
          <ul className="ks-badges">
            {badges.map((b) => (
              <li key={b.text}>
                <Icon name="check" size={16} />
                {b.text}
              </li>
            ))}
          </ul>
        </div>
        <div className="ks-hero-art">
          <img className="ks-art" src="/site/styles/loft-morning.webp" alt={t.hero.alt} width={1280} height={720} />
          <div className="ks-over ks-bubble ks-card">
            <img src={emote('bee-waiting')} alt="" width={36} height={36} />
            {t.hero.bubble}
          </div>
          <div className="ks-over ks-counts ks-card">
            <span><i className="dot work" />{t.hero.counts[0]}</span>
            <span><i className="dot ask" />{t.hero.counts[1]}</span>
            <span><i className="dot rest" />{t.hero.counts[2]}</span>
          </div>
        </div>
      </section>

      <section className="ks-section" id="team">
        <div className="ks-head">
          <h2>{t.team.title}</h2>
          <p>{t.team.lead}</p>
        </div>
        <div className="ks-row">
          {t.team.main.map((a) => (
            <article key={a.animal} className="ks-main ks-card">
              <img src={idle(a.animal)} alt="" width={140} height={140} loading="lazy" style={{ background: a.tint }} />
              <div>
                <h3>
                  {a.name}
                  <span> · {a.kind} · {a.room}</span>
                </h3>
                <p>{a.about}</p>
                <ul className="ks-tags">
                  {a.tags.map((tag) => (
                    <li key={tag} style={{ background: a.tint }}>{tag}</li>
                  ))}
                </ul>
                <p className="ks-quiet">{a.motto}</p>
              </div>
            </article>
          ))}
        </div>
        <h3 className="ks-sub">{t.team.optionalTitle}</h3>
        <div className="ks-row">
          {t.team.optional.map((a) => (
            <article key={a.animal} className="ks-mini ks-card">
              <img src={idle(a.animal)} alt="" width={64} height={64} loading="lazy" style={{ background: a.tint }} />
              <div>
                <b>{a.name} · {a.room}</b>
                <p>{a.about}</p>
              </div>
            </article>
          ))}
        </div>
        <p className="ks-quiet">{t.team.note}</p>
      </section>

      <section className="ks-section">
        <div className="ks-head">
          <h2>{t.states.title}</h2>
          <p>{t.states.lead}</p>
        </div>
        <div className="ks-row">
          {t.states.items.map((s) => (
            <div key={s.img} className={`ks-state ks-card${s.ask ? ' ask' : ''}`}>
              <img src={emote(s.img)} alt={s.alt} width={120} height={120} loading="lazy" />
              <b>{s.title}</b>
              <span>{s.text}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="ks-section" id="news">
        <div className="ks-head">
          <h2>{t.news.title}</h2>
          <p>{t.news.lead}</p>
        </div>
        <div className="ks-news">
          {t.news.items.map((n) => (
            <figure key={n.file} className={`ks-card${n.wide ? ' wide' : ''}`}>
              <img src={`/site/shots/${n.file}.webp`} alt={n.alt} loading="lazy" />
              <figcaption>
                <b>{n.title}</b>
                <span>{n.text}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="ks-section ks-split">
        <div className="ks-head">
          <h2>{t.panel.title}</h2>
          <p>{t.panel.lead}</p>
          <ol className="ks-steps">
            {t.panel.steps.map((s) => (
              <li key={s.b}>
                <b>{s.b}</b>
                {lang === 'zh' ? '：' : ': '}
                {s.t}
              </li>
            ))}
          </ol>
        </div>
        <figure className="ks-panel-wrap">
          <div className="ks-panel ks-card" aria-hidden="true">
            <div className="ks-panel-head">
              <img src={emote('bee-waiting')} alt="" width={52} height={52} loading="lazy" />
              <div>
                <b>{t.panel.room}</b>
                <span>{t.panel.who}</span>
              </div>
              <i className="ks-x">×</i>
            </div>
            <div className="ks-say">{t.panel.say}</div>
            <div className="ks-stats">
              {t.panel.stats.map(([v, l]) => (
                <div key={l}>
                  <b>{v}</b>
                  <span>{l}</span>
                </div>
              ))}
            </div>
            <div className="ks-ask">{t.panel.ask}</div>
            <b className="ks-panel-sub">{t.panel.waiting}</b>
            {t.panel.items.map(([title, sub]) => (
              <div key={title} className="ks-item">
                <span>{title}</span>
                <small>{sub}</small>
              </div>
            ))}
            <span className="ks-btn small">{t.panel.cta}</span>
          </div>
          <figcaption>{t.panel.caption}</figcaption>
        </figure>
      </section>

      {LOCAL_FIRST && (
        <section className="ks-local ks-card" id="local">
          <div className="ks-local-text">
            <h2>{t.local.title}</h2>
            <p>{t.local.lead}</p>
            <ul>
              {t.local.points.map((p) => (
                <li key={p.b}>
                  <Icon name={p.icon} size={22} />
                  <span>
                    <b>{p.b}</b>
                    {lang === 'zh' ? '：' : ': '}
                    {p.t}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="ks-local-side">
            <div className="ks-card ks-box">
              <b className="ks-box-title">
                <Icon name="screen" />
                {t.local.computer}
              </b>
              <div className="ks-chips">
                {t.local.chips.map((c) => (
                  <span key={c}>{c}</span>
                ))}
              </div>
              <small>{t.local.computerNote}</small>
            </div>
            <div className="ks-card ks-box">
              <b className="ks-box-title">{t.local.aiTitle}</b>
              {t.local.ai.map((a) => (
                <div key={a.name} className="ks-ai">
                  <span>{a.name}</span>
                  <span className={`ks-pill ${a.tone}`}>{a.tag}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="ks-local-cards">
            {t.local.cards.map((c) => (
              <div key={c.title} className="ks-card ks-box">
                <b>{c.title}</b>
                {c.code && <code>{c.code}</code>}
                <small>{c.text}</small>
              </div>
            ))}
          </div>
        </section>
      )}

      {LOCAL_FIRST && (
        <section className="ks-section">
          <div className="ks-head">
            <h2>{t.onboarding.title}</h2>
            <p>{t.onboarding.lead}</p>
          </div>
          <ol className="ks-row ks-onboard">
            {t.onboarding.steps.map((s, i) => (
              <li key={s.b} className="ks-card">
                <span className="ks-num-row">
                  <span className="ks-num">{i + 1}</span>
                  {s.animal && <img src={idle(s.animal)} alt="" width={32} height={32} loading="lazy" />}
                </span>
                <b>{s.b}</b>
                <span>{s.t}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="ks-section" id="styles">
        <div className="ks-head">
          <h2>{t.styles.title}</h2>
          <p>{t.styles.lead}</p>
        </div>
        <div className="ks-styles">
          {t.styles.items.map((s) => (
            <figure key={s.file} className="ks-card">
              <img src={`/site/styles/${s.file}.webp`} alt={s.name} loading="lazy" />
              <figcaption>{s.name}</figcaption>
            </figure>
          ))}
        </div>
        <h3 className="ks-sub">{t.styles.moreTitle}</h3>
        <div className="ks-styles">
          {t.styles.more.map((s) => (
            <figure key={s.file} className="ks-card">
              <img src={`/site/styles/${s.file}.webp`} alt={s.name} loading="lazy" />
              <figcaption>{s.name}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="ks-section" id="faq">
        <div className="ks-head">
          <h2>{t.faq.title}</h2>
        </div>
        <div className="ks-faq">
          {faq.map((f) => (
            <details key={f.q} className="ks-card">
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="ks-section ks-downloads" id="download">
        <div className="ks-head">
          <h2>{t.download.title}</h2>
        </div>
        <div className="ks-cards">
          <article className="ks-dl ks-card">
            <div className="ks-dl-head">
              <b>{t.download.desktop.name}</b>
              <span>{t.download.desktop.meta} · v{desktopPkg.version}</span>
            </div>
            <p>{t.download.desktop.text}</p>
            <a className="ks-btn" href={DESKTOP_URL}>{t.download.desktop.cta}</a>
            <a className="ks-link" href="kerooffice://live">{t.download.desktop.open}</a>
            <small>
              {t.download.desktop.note} <a href="#faq">{t.hero.why}</a>
            </small>
          </article>
          <article className="ks-dl ks-card">
            <div className="ks-dl-head">
              <b>{t.download.deck.name}</b>
              <span>{t.download.deck.meta} · v{deckVersion}</span>
            </div>
            <p>{t.download.deck.text}</p>
            <a className="ks-btn" href={DECK_URL} download>{t.download.deck.cta}</a>
            <ol>
              {t.download.deck.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </article>
          <article className="ks-dl ks-card">
            <div className="ks-dl-head">
              <b>{t.download.phone.name}</b>
              <span>{t.download.phone.meta}</span>
            </div>
            <p>{LOCAL_FIRST ? t.download.phone.textLocal : t.download.phone.text}</p>
          </article>
        </div>
      </section>

      <footer className="ks-foot">
        <span>{t.footer}</span>
        <span className="ks-foot-links">
          <a href="https://github.com/Jkeroromk">GitHub</a>
          <a href={t.lang.otherHref} hrefLang={lang === 'zh' ? 'en' : 'zh'}>{t.lang.other}</a>
        </span>
      </footer>
    </main>
  )
}
