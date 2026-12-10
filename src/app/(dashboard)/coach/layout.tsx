import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'

/**
 * Someone signed in under another role (a parent opening a link meant for their child, an admin in the
 * admin view) is sent to their own home instead of the sign-in page. Every page still checks the role itself.
 */
export default async function CoachLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (session?.user && session.user.role !== 'COACH') redirect('/')
  return <>{children}</>
}
