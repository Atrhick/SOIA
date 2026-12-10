import { notFound } from 'next/navigation'
import { getPlanFiles } from '@/lib/actions/event-plan-files'
import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { addTaskProps } from './overview-format'
import { PlanFilesClient } from './files-client'

/** /{role}/plans/[planId]/files: the plan's own files. Adults only; an under-18 is sent to their own page. */
export async function FilesPage({ planId, role }: { planId: string; role: PlanRouteRole }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/files' })
  if (plan.kind === 'minor') return null // guardPlanPage already redirected; keeps TypeScript narrow
  const files = await getPlanFiles(plan.header.planId)
  if (!files) notFound()
  return (
    <PlanShell header={plan.header} current="files" addTask={addTaskProps(plan)} readOnly={viewer.isImpersonating}>
      <PlanFilesClient planId={plan.header.planId} files={files} readOnly={viewer.isImpersonating} />
    </PlanShell>
  )
}
