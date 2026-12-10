import type { Metadata } from 'next'

// The Check-in desk's own minimal layout (SPEC P3-7): no dashboard sidebar, the desk draws its own header strip,
// full height for phones. No loading.tsx here, so a 404 or a sign-in redirect is real.
export const metadata: Metadata = {
  title: 'Check-in desk',
  robots: { index: false, follow: false },
}

export default function DeskLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-[100dvh] bg-gray-50">{children}</div>
}
