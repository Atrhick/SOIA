import { notFound } from 'next/navigation'
import { getRunOfShow } from '@/lib/event-plans/ros-server'
import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { addTaskProps } from './overview-format'
import { RosClient } from './ros-client'
import { viewOnlyRos } from './read-only'
import { guestAccessForViewer, guestCounts } from '@/lib/event-plans/guests-server'
import { canUseDesk } from '@/lib/event-plans/desk'

/** /{role}/plans/[planId]/run-of-show (RunOfShow.dc.html). Adults on the plan only. */
export async function RosPage({ planId, role }: { planId: string; role: PlanRouteRole }) {
  // Flag, viewer, plan; a minor is sent to their own page.
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/run-of-show' })
  if (plan.kind === 'minor') return null
  const loaded = await getRunOfShow(planId, viewer)
  if (!loaded) notFound()
  const ros = viewer.isImpersonating ? viewOnlyRos(loaded) : loaded
  // Phase 3: the Check-in card (counts for every adult; the desk button for FULL and DESK, never while viewing as).
  const [counts, access] = await Promise.all([guestCounts(planId), guestAccessForViewer(planId, viewer)])
  const deskHref = canUseDesk({ access, isMinor: viewer.isMinor, isImpersonating: viewer.isImpersonating }) ? `/desk/${planId}` : null
  return (
    <PlanShell header={plan.header} current="run-of-show" addTask={addTaskProps(plan)} readOnly={viewer.isImpersonating}>
      <RosClient ros={ros} printBase={`${plan.header.basePath}/run-of-show/print`} checkIn={{ counts, deskHref }} />
    </PlanShell>
  )
}
