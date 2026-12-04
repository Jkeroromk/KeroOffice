import type { Metadata } from 'next'
import Site from '@/components/site/Site'
import { SITE_COPY } from '@/lib/site/copy'
import './site.css'

// The official site in Chinese (English: app/en/page.tsx). In a computer's browser this is all of
// Kero Office: the office itself lives in the desktop app and on the phone (middleware.ts sends those
// straight to /live).

const t = SITE_COPY.zh

export const metadata: Metadata = {
  title: t.meta.title,
  description: t.meta.description,
  alternates: { canonical: '/', languages: { 'zh-CN': '/', en: '/en' } },
  openGraph: {
    title: t.meta.title,
    description: t.meta.description,
    siteName: 'Kero Office',
    locale: 'zh_CN',
    type: 'website',
    images: [{ url: '/site/og.jpg', width: 1200, height: 630, alt: 'Kero Office' }],
  },
  twitter: { card: 'summary_large_image', title: t.meta.title, description: t.meta.description, images: ['/site/og.jpg'] },
}

export default function Page() {
  return <Site lang="zh" />
}
