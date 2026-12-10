import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { eventPlanningOn, planViewerFromSession, noPlanViewerPath } from '@/lib/event-plans/server'
import { coachEventsOn, listCoachEventsForAdmin } from '@/lib/event-plans/coach-events-server'
import { CoachEventOversight } from '@/components/event-plans/coach-event-oversight'
import { NoBreak } from '@/components/ui/no-break'

export const dynamic = 'force-dynamic'

/** P3-14: every coach event, newest first, with the admin's approve / step in / archive actions. */
export default async function CoachEventsOversightPage() {
  if (!(await eventPlanningOn())) notFound()
  const viewer = await planViewerFromSession()
  if (!viewer) redirect(await noPlanViewerPath())
  if (!viewer.isAdmin || viewer.roleView !== 'ADMIN') notFound()

  const [rows, coachesOn] = await Promise.all([listCoachEventsForAdmin(), coachEventsOn()])

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="min-w-0">
        <nav aria-label="Breadcrumb" className="mb-2 text-[13px] text-gray-600">
          <Link href="/admin/plans" className="inline-flex min-h-[44px] items-center text-primary-700 underline underline-offset-2 hover:text-primary-900">
            Event plans
          </Link>
          <span aria-hidden="true"> / </span>
          Coach events
        </nav>
        <h1 className="text-2xl font-semibold text-gray-900">Coach events</h1>
        <p className="mt-1 text-sm text-gray-600">
          Events coaches made for their own programs, and how their plans are set up. Approve a <NoBreak>sign-up</NoBreak> page before guests can use it.
        </p>
        {!coachesOn && (
          <p className="mt-2 text-sm text-gray-700">
            <span aria-hidden="true">○ </span>
            Coaches can&apos;t make new events right now: &quot;Available to Coaches&quot; is off for Event planning. Plans they already run keep working.
          </p>
        )}
      </div>
      <CoachEventOversight rows={rows} viewerId={viewer.userId} />
    </div>
  )
}
