import { headers } from 'next/headers'
import { CALLBACK_PATH_HEADER } from '@/lib/safe-callback'
import { notFound, redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { eventPlanningOn, getPlanForViewer, planViewerFromSession, noPlanViewerPath } from '@/lib/event-plans/server'
import type { PlanForViewer, PlanViewer } from '@/lib/event-plans/types'
import { MinorPlanView } from '@/components/event-plans/minor-plan-view'
import { PlanShell } from './plan-shell'
import { OverviewBody } from './overview-sections'
import { addTaskProps } from './overview-format'
import { ArchivePlanSection, ArchivedPlanBanner } from './plan-archive'
import { viewOnlyPlan } from './read-only'

export type PlanRouteRole = 'ADMIN' | 'COACH' | 'AMBASSADOR'

/**
 * The three checks every plan page does first (BUILD-PHASE1.md):
 * 1. flag off -> 404; 2. no viewer -> /login; 3. not on the plan -> 404.
 * A minor is sent to /ambassador/plans/[planId] (their own view) unless `minorPage` is set.
 * Someone on the wrong role's route (e.g. a coach on /admin/plans/x) is sent to their own route.
 * An admin viewing as someone gets the plan with every edit flag off (view-as is read-only; the actions refuse).
 */
/** "?a=b" from the request (set by src/middleware.ts for plan paths), or "". Only appended to our own path. */
function requestQuery(): string {
  const here = headers().get(CALLBACK_PATH_HEADER) ?? ''
  const i = here.indexOf('?')
  return i >= 0 && here.length > i + 1 ? here.slice(i) : ''
}

export async function guardPlanPage(
  role: PlanRouteRole,
  planId: string,
  opts: { sub?: string; minorPage?: boolean; query?: string } = {}
): Promise<{ viewer: PlanViewer; plan: PlanForViewer }> {
  if (!(await eventPlanningOn())) notFound()
  const viewer = await planViewerFromSession()
  if (!viewer) redirect(await noPlanViewerPath())
  const plan = await getPlanForViewer(planId, viewer)
  if (!plan) notFound()
  const minorHere = opts.minorPage === true && role === 'AMBASSADOR'
  if ((viewer.isMinor || plan.kind === 'minor') && !minorHere) redirect(`/ambassador/plans/${planId}`)
  if (viewer.roleView !== role) {
    redirect(`/${viewer.roleView.toLowerCase()}/plans/${planId}${opts.sub ?? ''}${opts.query ?? requestQuery()}`)
  }
  return { viewer, plan: viewer.isImpersonating && plan.kind !== 'minor' ? viewOnlyPlan(plan) : plan }
}

/** /{role}/plans/[planId]: the plan overview (Main.dc.html). A minor gets their own view instead. */
export async function OverviewPage({ role, planId }: { role: PlanRouteRole; planId: string }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { minorPage: true })

  if (plan.kind === 'minor') {
    const amb = await prisma.ambassador.findUnique({ where: { userId: viewer.userId }, select: { firstName: true } })
    return <MinorPlanView plan={plan} viewerFirstName={amb?.firstName?.trim() || undefined} readOnly={viewer.isImpersonating} />
  }

  // Archive / restore: admins only (an archived plan opens for admins only anyway).
  const archivedAt = viewer.isAdmin
    ? (await prisma.eventPlan.findUnique({ where: { id: plan.header.planId }, select: { archivedAt: true } }))?.archivedAt ?? null
    : null

  return (
    <PlanShell header={plan.header} current="overview" addTask={archivedAt ? null : addTaskProps(plan)} readOnly={viewer.isImpersonating}>
      {archivedAt && <ArchivedPlanBanner planId={plan.header.planId} archivedOn={archivedAt.toISOString().slice(0, 10)} />}
      <OverviewBody plan={plan} />
      {viewer.isAdmin && !archivedAt && (
        <ArchivePlanSection
          planId={plan.header.planId}
          eventName={plan.header.eventName}
          taskCount={plan.totals.total}
          openCount={plan.totals.total - plan.totals.done}
        />
      )}
    </PlanShell>
  )
}
