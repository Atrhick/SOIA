import { notFound } from 'next/navigation'
import { getRunOfShow } from '@/lib/event-plans/ros-server'
import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { addTaskProps } from './overview-format'
import { RosClient } from './ros-client'

/** /{role}/plans/[planId]/run-of-show (RunOfShow.dc.html). Adults on the plan only. */
export async function RosPage({ planId, role }: { planId: string; role: PlanRouteRole }) {
  // Flag, viewer, plan; a minor is sent to their own page.
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/run-of-show' })
  if (plan.kind === 'minor') return null
  const ros = await getRunOfShow(planId, viewer)
  if (!ros) notFound()
  return (
    <PlanShell header={plan.header} current="run-of-show" addTask={addTaskProps(plan)}>
      <RosClient ros={ros} printBase={`${plan.header.basePath}/run-of-show/print`} />
    </PlanShell>
  )
}
