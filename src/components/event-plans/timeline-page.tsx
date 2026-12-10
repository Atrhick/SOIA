import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { addTaskProps } from './overview-format'
import { TimelineClient } from './timeline-client'

/** /{role}/plans/[planId]/timeline (Timeline.dc.html). */
export async function TimelinePage({ planId, role }: { planId: string; role: PlanRouteRole }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/timeline' })
  if (plan.kind === 'minor') return null // guardPlanPage already redirected
  return (
    <PlanShell header={plan.header} current="timeline" addTask={addTaskProps(plan)} readOnly={viewer.isImpersonating}>
      <TimelineClient plan={plan} />
    </PlanShell>
  )
}
