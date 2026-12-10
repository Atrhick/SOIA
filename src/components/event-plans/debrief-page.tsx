import { notFound } from 'next/navigation'
import { getDebriefForViewer } from '@/lib/event-plans/debrief-server'
import { viewOnlyDebrief } from '@/lib/event-plans/debrief'
import { templatePreviewCounts } from '@/lib/event-plans/saved-templates-server'
import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { addTaskProps, headerZone } from './overview-format'
import { DebriefClient } from './debrief-client'
import { SaveTemplatePanel } from './templates-save-panel'

/**
 * /{role}/plans/[planId]/debrief (Debrief.dc.html, SPEC P3-8). Adults on the plan only: an under-18 is sent to
 * their own page by guardPlanPage and the loader refuses them too. Viewing as someone: every change is off.
 */
export async function DebriefPage({ planId, role }: { planId: string; role: PlanRouteRole }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/debrief' })
  if (plan.kind === 'minor') return null // guardPlanPage already redirected; keeps TypeScript narrow
  const loaded = await getDebriefForViewer(planId, viewer)
  if (!loaded) notFound()
  const d = viewer.isImpersonating ? viewOnlyDebrief(loaded.debrief) : loaded.debrief
  const preview = d.isOpen && d.canSaveTemplate ? await templatePreviewCounts(planId) : null

  return (
    <PlanShell header={plan.header} current="debrief" addTask={addTaskProps(plan)} readOnly={viewer.isImpersonating}>
      <DebriefClient
        d={d}
        basePath={plan.header.basePath}
        zone={headerZone(plan.header)}
        templateSlot={
          preview ? (
            <SaveTemplatePanel
              planId={planId}
              eventName={d.eventName}
              preview={preview}
              debriefClosed={d.closedAt !== null}
              savedTemplate={d.savedTemplate}
              readOnly={viewer.isImpersonating}
            />
          ) : null
        }
      />
    </PlanShell>
  )
}
