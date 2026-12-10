import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { addTaskProps } from './overview-format'
import { TeamsClient } from './teams-client'

/** /{role}/plans/[planId]/teams (Workstream.dc.html). `?team=<id>` picks a team. */
export async function TeamsPage({
  planId,
  role,
  team,
  searchParams,
}: {
  planId: string
  role: PlanRouteRole
  team?: string | string[]
  searchParams?: Record<string, string | string[] | undefined>
}) {
  // Flag, viewer, plan; a minor is sent to their own page (BUILD-PHASE1.md, the three steps).
  // Keep every query value (?team=, ?task=, ...) on the wrong-role redirect.
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(searchParams ?? (team ? { team } : {}))) {
    for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, one)
  }
  const qs = q.toString()
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/teams', query: qs ? `?${qs}` : undefined })
  if (plan.kind === 'minor') return null // guardPlanPage already redirected; keeps TypeScript narrow
  const teamParam = Array.isArray(team) ? team[0] : team
  return (
    <PlanShell header={plan.header} current="teams" addTask={addTaskProps(plan)} readOnly={viewer.isImpersonating}>
      <TeamsClient plan={plan} viewerId={viewer.userId} teamParam={teamParam ?? null} />
    </PlanShell>
  )
}
