import type { Metadata } from 'next'
import Site from '@/components/site/Site'
import { SITE_COPY } from '@/lib/site/copy'
import '../site.css'

// The official site in English (Chinese: app/page.tsx).

const t = SITE_COPY.en

export const metadata: Metadata = {
  title: t.meta.title,
  description: t.meta.description,
  alternates: { canonical: '/en', languages: { 'zh-CN': '/', en: '/en' } },
  openGraph: {
    title: t.meta.title,
    description: t.meta.description,
    siteName: 'Kero Office',
    locale: 'en_US',
    type: 'website',
    images: [{ url: '/site/og.jpg', width: 1200, height: 630, alt: 'Kero Office' }],
  },
  twitter: { card: 'summary_large_image', title: t.meta.title, description: t.meta.description, images: ['/site/og.jpg'] },
}

export default function Page() {
  return <Site lang="en" />
}
