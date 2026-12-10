import { notFound, redirect } from 'next/navigation'
import { eventPlanningOn, getPlanSetupData, planViewerFromSession, noPlanViewerPath } from '@/lib/event-plans/server'
import { SetupClient } from '@/components/event-plans/setup-client'
import { daysBetween, todayKey } from '@/components/event-plans/overview-format'

export const dynamic = 'force-dynamic'

export default async function PlanThisEventPage({ params }: { params: { eventId: string } }) {
  if (!(await eventPlanningOn())) notFound()
  const viewer = await planViewerFromSession()
  if (!viewer) redirect(await noPlanViewerPath())
  if (!viewer.isAdmin || viewer.roleView !== 'ADMIN') notFound()

  // Admins only here, so two people with the same name and role are told apart by email (N5).
  const data = await getPlanSetupData(params.eventId, { showEmails: true })
  if (!data) notFound()
  if (data.event.existingPlanId) redirect(`/admin/plans/${data.event.existingPlanId}`)

  return <SetupClient data={data} daysToGo={daysBetween(todayKey(), data.event.eventDay)} />
}
