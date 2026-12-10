import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { eventPlanningOn, noPlanViewerPath, planViewerFromSession } from '@/lib/event-plans/server'
import { listSavedTemplatesForAdmin } from '@/lib/event-plans/saved-templates-server'
import { SavedTemplatesList } from '@/components/event-plans/saved-templates-list'

export const dynamic = 'force-dynamic'

/** /admin/plans/templates (SPEC P3-9): saved templates, admins only. Viewing as someone else = read-only. */
export default async function SavedTemplatesPage() {
  if (!(await eventPlanningOn())) notFound()
  const viewer = await planViewerFromSession()
  if (!viewer) redirect(await noPlanViewerPath())
  if (!viewer.isAdmin || viewer.roleView !== 'ADMIN') notFound()

  const rows = await listSavedTemplatesForAdmin()
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="min-w-0">
        <nav aria-label="Breadcrumb" className="mb-2 text-[13px] text-gray-600">
          <Link href="/admin/plans" className="inline-flex min-h-[24px] items-center text-primary-700 underline underline-offset-2 hover:text-primary-900">
            Event plans
          </Link>
          <span aria-hidden="true"> / </span>
          Saved templates
        </nav>
        <h1 className="text-2xl font-semibold text-gray-900">Saved templates</h1>
        <p className="mt-1 text-sm text-gray-600">
          Finished plans saved with &quot;Save as template&quot;. They show under &quot;Saved&quot; when you plan an event. Names, contacts, guests
          and dates are never kept, only the shape of the plan.
        </p>
      </div>
      <SavedTemplatesList rows={rows} readOnly={viewer.isImpersonating} />
    </div>
  )
}
