import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { pausedCoachLine } from '@/lib/coach-path/server'

/**
 * Someone signed in under another role (a parent opening a link meant for their child, an admin in the
 * admin view) is sent to their own home instead of the sign-in page. Every page still checks the role itself.
 */
export default async function CoachLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (session?.user && session.user.role !== 'COACH') redirect('/')
  // Paused (Release 3): one neutral line on every coach page. No reason is ever shown.
  const paused = session?.user ? await pausedCoachLine(session.user.id) : null
  return (
    <>
      {paused && <p role="status" className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 font-medium text-amber-900" data-coach-paused>{paused}</p>}
      {children}
    </>
  )
}
