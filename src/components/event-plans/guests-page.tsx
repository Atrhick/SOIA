import { notFound } from 'next/navigation'
import { loadGuestList } from '@/lib/event-plans/guests-server'
import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { addTaskProps, todayFromHeader } from './overview-format'
import { GuestsClient } from './guests-client'

/**
 * /{role}/plans/[planId]/guests (SPEC P3-5). FULL, DESK and COUNTS viewers; an under-18 is sent to their own
 * page by guardPlanPage. Guest access, and the removal of emails and phones below FULL, happen in loadGuestList.
 * View-as is read-only: every "may change" flag is turned off here.
 */
export async function GuestsPage({ planId, role }: { planId: string; role: PlanRouteRole }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/guests' })
  if (plan.kind === 'minor') return null // guardPlanPage already redirected; keeps TypeScript narrow
  const loaded = await loadGuestList(planId, viewer)
  if (!loaded || loaded.access === 'NONE') notFound()
  const readOnly = viewer.isImpersonating
  const data = {
    ...loaded,
    today: todayFromHeader(plan.header),
    ...(readOnly ? { canAdd: false, canUpload: false, canErase: false, canExport: false, canCopyConsentLink: false, signup: loaded.signup } : {}),
  }
  return (
    <PlanShell header={plan.header} current="guests" addTask={addTaskProps(plan)} readOnly={readOnly}>
      <GuestsClient data={data} planId={planId} readOnly={readOnly} />
    </PlanShell>
  )
}
