import { notFound } from 'next/navigation'
import { getPeopleForViewer } from '@/lib/event-plans/people-server'
import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { addTaskProps } from './overview-format'
import { PeopleTeamList } from './people-team-list'
import { PeopleContacts } from './people-contacts'

/** /{role}/plans/[planId]/people (People.dc.html). Adults only: an under-18 is sent to their own page. */
export async function PeoplePage({ planId, role }: { planId: string; role: PlanRouteRole }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/people' })
  if (plan.kind === 'minor') return null // guardPlanPage already redirected; keeps TypeScript narrow
  const people = await getPeopleForViewer(planId, viewer)
  if (!people) notFound()
  return (
    <PlanShell header={plan.header} current="people" addTask={addTaskProps(plan)}>
      <div className="flex min-w-0 flex-col gap-5">
        <PeopleTeamList data={people} />
        <PeopleContacts data={people} />
      </div>
    </PlanShell>
  )
}
