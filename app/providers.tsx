'use client'
import { ClerkProvider } from '@clerk/nextjs'
import { dark } from '@clerk/themes'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import LaunchSplash from '@/components/LaunchSplash'
import InstallHint from '@/components/InstallHint'

// Clerk's sign-in card follows Kero Office's light / dark theme (<html data-theme>).
function useTheme(): 'light' | 'dark' {
  const [theme, setTheme] = useState<'light' | 'dark'>('dark')
  useEffect(() => {
    const el = document.documentElement
    const read = () => setTheme(el.dataset.theme === 'light' ? 'light' : 'dark')
    read()
    const obs = new MutationObserver(read)
    obs.observe(el, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [])
  return theme
}

export function Providers({ children }: { children: React.ReactNode }) {
  const theme = useTheme()
  // /login is always the light, cream office card: Clerk's dark theme there inverts the Apple / GitHub icons
  // (they turned pale) and sets light input text, so it is only applied on the other pages.
  const isLogin = usePathname()?.startsWith('/login') ?? false
  const isDark = theme === 'dark' && !isLogin
  return (
    <ClerkProvider
      localization={{
        signIn: {
          start: {
            title: '登入 Kero Office',
            subtitle: '小伙伴们在办公室等你',
            actionText: '还没有账号？',
            actionLink: '注册',
          },
        },
        dividerText: '或者',
        formFieldLabel__emailAddress_username: '邮箱或用户名',
        formFieldInputPlaceholder__emailAddress_username: '输入邮箱或用户名',
        formButtonPrimary: '继续',
      }}
      appearance={{
        theme: isDark ? dark : undefined,
        variables: {
          colorPrimary: '#4ed1ff',
          colorPrimaryForeground: '#0b0b0c',
          colorBackground: isDark ? '#121215' : '#ffffff',
          colorInput: isDark ? '#08080a' : '#f2f2f5',
          colorForeground: isDark ? '#ececee' : '#121214',
          borderRadius: '10px',
          fontFamily: 'var(--font-geist), system-ui, sans-serif',
        },
      }}
    >
      <LaunchSplash />
      <InstallHint />
      {children}
    </ClerkProvider>
  )
}
