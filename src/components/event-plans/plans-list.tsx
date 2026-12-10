import { nb, NoBreak } from '@/components/ui/no-break'
import Link from 'next/link'
import { ArrowLeft, ClipboardList } from 'lucide-react'
import { notFound, redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { eventPlanningOn, listPlansForViewer, planViewerFromSession, noPlanViewerPath } from '@/lib/event-plans/server'
import { coachNamesForPlans } from '@/lib/event-plans/coach-events-server'
import { VIEWER_ROLE_LABEL, daysToGoWords, fmtDay } from './overview-format'

type Role = 'ADMIN' | 'COACH' | 'AMBASSADOR'

/** /{role}/plans: the plans this person is on (admins: every active plan). */
export async function PlansList({ role }: { role: Role }) {
  if (!(await eventPlanningOn())) notFound()
  const viewer = await planViewerFromSession()
  if (!viewer) redirect(await noPlanViewerPath())
  if (viewer.roleView !== role) redirect(`/${viewer.roleView.toLowerCase()}/plans`)

  const plans = await listPlansForViewer(viewer)
  // P3-14 (admins): "Coach: {name}" on plans for a coach's event.
  const coachNames = role === 'ADMIN' && viewer.isAdmin ? await coachNamesForPlans(plans.map((p) => p.planId)) : new Map<string, string>()
  const base = `/${role.toLowerCase()}/plans`

  // Every team the viewer leads on each listed plan (listPlansForViewer gives only one team name).
  const led = new Map<string, string[]>()
  if (plans.length > 0) {
    const rows = await prisma.planTeam.findMany({
      where: { planId: { in: plans.map((p) => p.planId) }, leadId: viewer.userId },
      select: { planId: true, name: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    })
    for (const r of rows) led.set(r.planId, [...(led.get(r.planId) ?? []), r.name])
  }
  const chip = 'rounded-full bg-gray-100 px-2.5 py-1 text-gray-700'
  // Admins only: archived plans, so they can be opened and restored (they are out of every other list).
  const archived =
    role === 'ADMIN' && viewer.isAdmin
      ? await prisma.eventPlan.findMany({
          where: { archivedAt: { not: null } },
          select: { id: true, archivedAt: true, event: { select: { name: true, startDate: true } } },
          orderBy: { archivedAt: 'desc' },
          take: 50,
        })
      : []

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {role !== 'AMBASSADOR' && (
            <nav aria-label="Breadcrumb" className="mb-2 text-[13px] text-gray-600">
              <Link
                href={role === 'ADMIN' ? '/admin/events' : '/coach/events'}
                className="inline-flex min-h-[24px] items-center text-primary-700 underline underline-offset-2 hover:text-primary-900"
              >
                Events
              </Link>
              <span aria-hidden="true"> / </span>
              Event plans
            </nav>
          )}
          <h1 className="text-2xl font-semibold text-gray-900">Event plans</h1>
          <p className="mt-1 text-sm text-gray-600">
            <NoBreak>{role === 'ADMIN'
              ? nb('Every event being planned, with its teams, tasks and weekly check-in.')
              : 'The events you are helping to plan.'}</NoBreak>
          </p>
        </div>
        {role === 'ADMIN' && (
          <Link
            href="/admin/events"
            className="inline-flex min-h-[44px] items-center rounded-lg bg-primary-700 px-4 text-sm font-semibold text-white hover:bg-primary-800"
          >
            Plan an event
          </Link>
        )}
        {role === 'ADMIN' && (
          <Link
            href="/admin/plans/coach-events"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-900 hover:bg-gray-50"
          >
            Coach events
          </Link>
        )}
        {role === 'ADMIN' && viewer.isAdmin && (
          <Link
            href="/admin/plans/templates"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-900 hover:bg-gray-50"
          >
            Saved templates
          </Link>
        )}
      </div>

      {plans.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-700">
          {role === 'ADMIN' ? (
            <>
              No event plans yet. Open{' '}
              <Link href="/admin/events" className="font-medium text-primary-700 hover:underline">Events</Link> and choose
              &quot;Plan this event&quot; on an event.
            </>
          ) : (
            'You are not on any event plan right now. When a lead adds you to a team, the plan shows up here.'
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((p) => {
            const togo = daysToGoWords(p.daysToGo)
            const leads = led.get(p.planId) ?? []
            const shown = leads.slice(0, 2)
            const rest = leads.slice(2)
            return (
              <li key={p.planId}>
                <Link
                  href={`${base}/${p.planId}`}
                  className="flex h-full min-h-[44px] flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 hover:border-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="break-words text-base font-semibold text-gray-900">{p.eventName}</div>
                      <div className="mt-0.5 text-sm text-gray-600">{fmtDay(p.eventDay, { year: true })}</div>
                      {coachNames.get(p.planId) && <div className="mt-0.5 text-sm text-gray-700">Coach: {coachNames.get(p.planId)}</div>}
                    </div>
                    <div className="flex-none rounded-lg bg-primary-900 px-3 py-1.5 text-center text-white">
                      <div className="text-lg font-bold leading-none">{togo.big}</div>
                      <div className="mt-0.5 text-[11px] text-primary-200">{togo.small}</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[13px]">
                    <span className={chip}>{VIEWER_ROLE_LABEL[p.myRole]}</span>
                    {leads.length > 1 && <span className={chip}>Lead of {leads.length} teams</span>}
                    {leads.length > 0
                      ? shown.map((name, i) => (
                          <span key={`${i}-${name}`} className={chip}>{name}</span>
                        ))
                      : p.teamName && <span className={chip}>{p.teamName}</span>}
                    {rest.length > 0 && (
                      <span className={chip}>
                        +{rest.length}
                        <span className="sr-only"> more: {rest.join(', ')}</span>
                      </span>
                    )}
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      {archived.length > 0 && (
        <section aria-labelledby="archived-plans-h" className="rounded-xl border border-gray-200 bg-white p-4">
          <h2 id="archived-plans-h" className="text-base font-semibold text-gray-900">Archived plans</h2>
          <p className="mt-1 text-sm text-gray-600">Only admins see these. Open one to restore it.</p>
          <ul className="mt-2 divide-y divide-gray-100">
            {archived.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 py-1">
                <Link
                  href={`${base}/${p.id}`}
                  className="inline-flex min-h-[44px] min-w-0 items-center break-words font-medium text-primary-700 underline underline-offset-2 hover:text-primary-900"
                >
                  {p.event.name}
                </Link>
                <span className="text-[13px] text-gray-600">
                  Event {fmtDay(p.event.startDate.toISOString().slice(0, 10), { year: true })} · archived{' '}
                  {fmtDay(p.archivedAt!.toISOString().slice(0, 10), { year: true })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/**
 * The friendly "not found" page for plan routes (each role's plans/not-found.tsx; the response stays a real 404).
 * Shown for a bad plan id, a plan the viewer isn't on, and while event planning is turned off.
 */
export function PlanNotFound({ role }: { role: Role }) {
  const base = `/${role.toLowerCase()}/plans`
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link
        href={base}
        className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-primary-700 underline underline-offset-2 hover:text-primary-900"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to Event plans
      </Link>
      <div className="rounded-xl border border-gray-200 bg-white p-6 text-center">
        <ClipboardList className="mx-auto mb-3 h-10 w-10 text-gray-300" aria-hidden="true" />
        <h1 className="text-xl font-semibold text-gray-900">Plan not found</h1>
        <p className="mt-2 text-gray-600">
          It may have been removed, or it isn&apos;t available to you. If someone sent you this link, ask them to add you to
          the plan.
        </p>
      </div>
    </div>
  )
}
