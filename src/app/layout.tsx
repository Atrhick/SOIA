import type { Metadata, Viewport } from 'next'
import './fonts.css'
import './globals.css'
import { FONT_CLASS, FontPreload } from '@/lib/fonts'
import { Providers } from '@/components/providers'
import { ServiceWorkerRegistration } from '@/components/pwa/install-prompt'
import { AppUpdateWatcher } from '@/components/pwa/app-update'

export const metadata: Metadata = {
  title: 'NowTRANSFORMED Back Office',
  description: 'Coach and Administrator portal for NowTRANSFORMED',
  applicationName: 'NowTRANSFORMED',
  appleWebApp: { capable: true, title: 'NowTRANSFORMED', statusBarStyle: 'default' },
}

export const viewport: Viewport = {
  themeColor: '#ffffff',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body className={FONT_CLASS.inter}>
        <FontPreload fonts={['inter']} />
        <Providers>{children}</Providers>
        <ServiceWorkerRegistration />
        <AppUpdateWatcher />
      </body>
    </html>
  )
}
