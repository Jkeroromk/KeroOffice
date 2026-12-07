'use client'
import { SignIn } from '@clerk/nextjs'
import { KeroMark } from '@/components/mail/Chrome'
import { TEAMS } from '@/lib/live/teams'
import '../../live/live.css'

// Kero Office is single-user: sign-in only, no sign-up. Styled like the office view
// (sky, cream cards, rounded type); Clerk's own card is embedded and themed.

const ROUNDED =
  "ui-rounded, 'SF Pro Rounded', 'Hiragino Maru Gothic ProN', 'Arial Rounded MT Bold', var(--font-geist), 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif"

export default function LoginPage() {
  return (
    <main className="lv lv-login" data-daypart="day">
      <div className="lv-sky" aria-hidden="true" />
      <div className="lv-cloud c1" aria-hidden="true" />
      <div className="lv-cloud c2" aria-hidden="true" />
      <div className="lv-cloud c3" aria-hidden="true" />

      <section className="lv-login-hero">
        <div className="lv-login-brand">
          <KeroMark size={44} />
          <span>Kero Office</span>
        </div>
        <h1>欢迎回到 Kero Office</h1>
        <p>十位同事都在等你上班。</p>
        {/* The ten coworkers as their 2D emote faces (one frame of each emote sheet, public/site/emotes). */}
        <ul className="lv-login-team" aria-label="Kero Office 的十位同事">
          {TEAMS.map((t, i) => (
            <li key={t.id} style={{ animationDelay: `${(i % 5) * -0.6 - Math.floor(i / 5) * 0.3}s` }}>
              <img src={`/site/emotes/${t.animal}-idle.webp`} alt="" width={96} height={96} style={{ background: t.colors.wall }} />
              <span>{t.char}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="lv-login-card">
        <SignIn
          routing="hash"
          appearance={{
            variables: {
              colorPrimary: '#f2b63d',
              colorPrimaryForeground: '#5a3a00',
              colorBackground: '#fffaf0',
              colorInput: '#ffffff',
              colorInputForeground: '#5a4433',
              colorForeground: '#5a4433',
              colorMutedForeground: '#8a7260',
              colorNeutral: '#5a4433',
              borderRadius: '16px',
              fontFamily: ROUNDED,
              fontSize: '15px',
            },
            elements: {
              rootBox: { width: '100%' },
              cardBox: {
                width: '100%',
                border: 'none',
                borderRadius: '28px',
                boxShadow: '0 4px 0 #e8d6b8, 0 24px 60px rgba(60, 40, 20, 0.18)',
                background: '#fffaf0',
              },
              card: { background: '#fffaf0', boxShadow: 'none', border: 'none', padding: '32px 28px 24px' },
              headerTitle: { fontWeight: 850, fontSize: '22px', color: '#5a4433' },
              headerSubtitle: { color: '#8a7260' },
              socialButtonsIconButton: {
                borderRadius: '999px',
                border: '2px solid rgba(90, 68, 51, 0.14)',
                background: '#ffffff',
                boxShadow: '0 3px 0 #eadcc4',
                height: '46px',
              },
              socialButtonsBlockButton: {
                borderRadius: '999px',
                border: '2px solid rgba(90, 68, 51, 0.14)',
                background: '#ffffff',
                boxShadow: '0 3px 0 #eadcc4',
              },
              // brand colours: Apple / GitHub black (the dark theme inverts them to a pale grey)
              socialButtonsProviderIcon__apple: { filter: 'none', opacity: 1 },
              socialButtonsProviderIcon__github: { filter: 'none', opacity: 1 },
              dividerLine: { background: 'rgba(90, 68, 51, 0.14)' },
              formFieldInput: {
                borderRadius: '14px',
                border: '2px solid rgba(90, 68, 51, 0.14)',
                background: '#ffffff',
                color: '#5a4433',
                WebkitTextFillColor: '#5a4433',
                caretColor: '#5a4433',
                boxShadow: 'none',
                '&::placeholder': { color: '#b09a86', WebkitTextFillColor: '#b09a86' },
                '&:focus': { borderColor: '#f2b63d', boxShadow: '0 0 0 3px rgba(242, 182, 61, 0.25)' },
                '&:-webkit-autofill': { WebkitBoxShadow: '0 0 0 40px #ffffff inset', WebkitTextFillColor: '#5a4433' },
              },
              formButtonPrimary: {
                borderRadius: '999px',
                background: '#f2b63d',
                color: '#5a3a00',
                fontWeight: 800,
                boxShadow: '0 4px 0 #c98f1f',
                textTransform: 'none',
              },
              footer: { background: '#f6ead3', borderTop: 'none' },
              footerActionLink: { color: '#c98f1f', fontWeight: 700 },
            },
          }}
        />
      </section>
    </main>
  )
}
