import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { hostedNights } from '@/lib/coach-path/practice-nights-server'
import { PRACTICE_NIGHTS_ON } from '@/lib/package-b-switch'
import { HostNights } from '@/components/practice-nights/host-nights'

export const dynamic = 'force-dynamic'

/** The host's practice nights (linked from the host emails). */
export default async function CoachPracticeNightsPage() {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') redirect('/login')
  if (!PRACTICE_NIGHTS_ON) notFound()
  const nights = await hostedNights(session.user.id)
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-900">Practice nights</h1>
        <p className="text-gray-600">The practice nights you&apos;re hosting. Afterwards, mark each coach Done or Second try.</p>
      </div>
      {nights.length === 0 ? <p className="rounded-xl border border-gray-200 bg-white p-5 text-gray-700">You&apos;re not hosting a practice night right now.</p> : <HostNights nights={nights} me={session.user.id} readOnly={!!session.user.isImpersonating} />}
    </div>
  )
}
