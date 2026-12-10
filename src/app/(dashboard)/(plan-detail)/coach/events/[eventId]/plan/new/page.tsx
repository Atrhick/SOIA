import { notFound, redirect } from 'next/navigation'
import { eventPlanningOn, planViewerFromSession, noPlanViewerPath } from '@/lib/event-plans/server'
import { coachEventsOn, coachPlanSetupData } from '@/lib/event-plans/coach-events-server'
import { SetupClient } from '@/components/event-plans/setup-client'
import { daysBetween, todayKey } from '@/components/event-plans/overview-format'

export const dynamic = 'force-dynamic'

/**
 * P3-14: "Plan this event" on a coach's own event. The same set-up screen as admins (Meeting, Conference or
 * Blank; no saved templates), with the lead pickers cut down to the coach's own people and the safeguarding
 * picker to approved leads. A real 404 unless "Available to Coaches" is on and the event is the coach's own.
 */
export default async function CoachPlanThisEventPage({ params }: { params: { eventId: string } }) {
  if (!(await eventPlanningOn())) notFound()
  const viewer = await planViewerFromSession()
  if (!viewer) redirect(await noPlanViewerPath())
  if (viewer.roleView !== 'COACH' || viewer.isMinor) notFound()
  if (!(await coachEventsOn())) notFound()

  const data = await coachPlanSetupData(params.eventId, viewer)
  if (!data) notFound()
  if (data.event.existingPlanId) redirect(`/coach/plans/${data.event.existingPlanId}`)

  return (
    <SetupClient
      data={data}
      daysToGo={daysBetween(todayKey(), data.event.eventDay)}
      basePath="/coach"
      safeguardingChoices={data.safeguardingChoices}
      defaultEventLeadId={data.adults.some((a) => a.id === viewer.userId) ? viewer.userId : ''}
    />
  )
}
