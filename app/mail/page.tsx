import { Suspense } from 'react'
import MailApp from '@/components/mail/MailApp'

export default function MailPage() {
  // MailApp reads ?view= from the URL
  return (
    <Suspense>
      <MailApp />
    </Suspense>
  )
}
