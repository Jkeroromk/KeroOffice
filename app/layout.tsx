import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import './globals.css'
import { Providers } from './providers'

const geist = localFont({ src: './fonts/GeistVF.woff', variable: '--font-geist', weight: '100 900' })
const geistMono = localFont({ src: './fonts/GeistMonoVF.woff', variable: '--font-geist-mono', weight: '100 900' })

export const metadata: Metadata = {
  title: 'Kero Office',
  description: 'Gmail, Yahoo and support@ in one inbox',
  // Installable as an app: phone "Add to Home Screen", desktop Chrome / Edge "Install"
  manifest: '/manifest.webmanifest',
  applicationName: 'Kero Office',
  // black-translucent: the Home Screen app draws under the status bar (the office sky reaches the top);
  // every page pads its top with env(safe-area-inset-top)
  appleWebApp: { capable: true, title: 'Kero Office', statusBarStyle: 'black-translucent' },
  icons: { icon: '/favicon.ico', apple: '/apple-touch-icon.png' },
  formatDetection: { telephone: false },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#eeeef1' },
    { media: '(prefers-color-scheme: dark)', color: '#08080a' },
  ],
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh" suppressHydrationWarning>
      <head>
        {/* Before first paint: pick the theme (saved choice, else the system's) and
            hide the launch splash if it already played in this tab. Settings saved under
            the old hive: prefix (before the Hive → Kero Office rename) move to kero: once. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{for(var i=localStorage.length-1;i>=0;i--){var k=localStorage.key(i);if(k&&k.indexOf('hive:')===0){var n='kero:'+k.slice(5);if(localStorage.getItem(n)===null)localStorage.setItem(n,localStorage.getItem(k));localStorage.removeItem(k)}}}catch(e){}try{var d=document.documentElement,t=localStorage.getItem('kero:theme');if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';d.dataset.theme=t;if(sessionStorage.getItem('kero:launched')==='1')d.classList.add('kero-launched')}catch(e){}",
          }}
        />
      </head>
      <body className={`${geist.variable} ${geistMono.variable}`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
