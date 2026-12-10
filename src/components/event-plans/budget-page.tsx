import { notFound } from 'next/navigation'
import { getBudgetForViewer } from '@/lib/event-plans/budget-server'
import { isBudgetTeam } from '@/lib/event-plans/budget'
import { guestCounts } from '@/lib/event-plans/guests-server'
import { PlanShell } from './plan-shell'
import { guardPlanPage, type PlanRouteRole } from './overview-page'
import { addTaskProps, todayFromHeader } from './overview-format'
import { BudgetClient, type BudgetSummary } from './budget-client'
import { viewOnlyBudget } from './read-only'

/** /{role}/plans/[planId]/budget (Budget.dc.html). Adults on the plan only; a minor is sent to their own page. */
export async function BudgetPage({ planId, role }: { planId: string; role: PlanRouteRole }) {
  const { viewer, plan } = await guardPlanPage(role, planId, { sub: '/budget' })
  if (plan.kind === 'minor') return null // guardPlanPage already redirected; keeps TypeScript narrow
  const loaded = await getBudgetForViewer(planId, viewer)
  if (!loaded) notFound()
  const budget = viewer.isImpersonating ? viewOnlyBudget(loaded) : loaded
  const guests = await guestCounts(planId)

  const team = plan.teams.find((t) => isBudgetTeam(t.name)) ?? null
  const milestone =
    plan.milestones.find((m) => m.name.trim().toLowerCase() === 'budget approved') ??
    (team ? plan.milestones.find((m) => m.teamId === team.id && !m.done) ?? null : null)
  const today = todayFromHeader(plan.header)
  const teamTasks = team ? plan.tasks.filter((t) => t.teamId === team.id && t.group !== 'DONE') : []
  // Still to do before sign-off: the team's open tasks due by the milestone (or, with no milestone day, the next few).
  const by = milestone && !milestone.done ? milestone.dueDay : null
  const upcoming = teamTasks
    .filter((t) => !t.overdue && t.dueDay !== null && (by ? t.dueDay <= by : true))
    .sort((a, b) => (a.dueDay! < b.dueDay! ? -1 : a.dueDay! > b.dueDay! ? 1 : 0))
    .slice(0, by ? 5 : 3)
  const summary: BudgetSummary = {
    today,
    team: team ? { name: team.name, status: team.status ?? team.suggested, lead: team.lead.name, statusNote: team.statusNote } : null,
    milestone,
    overdueTasks: teamTasks.filter((t) => t.overdue).map((t) => ({ title: t.title, dueDay: t.dueDay })),
    upcomingTasks: upcoming.map((t) => ({ title: t.title, dueDay: t.dueDay })),
    teams: plan.teams.map((t) => ({ id: t.id, name: t.name })),
    // Phase 3 (GUESTS): places and registered guests from guestCounts (counts only, no names).
    capacity: guests.capacity,
    registered: guests.capacity !== null || guests.registered > 0 ? guests.registered : null,
    minorsRegistered: guests.minors,
    priceNote: guests.priceNote,
  }

  return (
    <PlanShell header={plan.header} current="budget" addTask={addTaskProps(plan)} readOnly={viewer.isImpersonating}>
      <BudgetClient budget={budget} summary={summary} />
    </PlanShell>
  )
}
