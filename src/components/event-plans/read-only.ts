import type { PlanAdultDTO } from '@/lib/event-plans/types'
import type { PeopleDTO } from '@/lib/event-plans/contacts'
import type { BudgetDTO } from '@/lib/event-plans/budget'
import type { RosDTO } from '@/lib/event-plans/ros-server'

/**
 * View-as is read-only (the plan actions refuse while `viewer.isImpersonating`). The pages turn every
 * "may change" flag off in what they hand the screens, so no Add/Edit/Update control is offered;
 * everything shown stays the same. Pure, no server code: the plan pages (server) call these.
 */

/** Plan: no task/team edits, no plan-level edits (Add task, Add team, Log a decision, check-in, milestones). */
export function viewOnlyPlan<P extends PlanAdultDTO>(plan: P): P {
  return {
    ...plan,
    header: { ...plan.header, canEditPlan: false },
    tasks: plan.tasks.map((t) => ({ ...t, canEdit: false })),
    teams: plan.teams.map((t) => ({ ...t, canEdit: false })),
  }
}

/** People tab: no contact add/edit/archive, no under-18 day details. */
export function viewOnlyPeople(people: PeopleDTO): PeopleDTO {
  return {
    ...people,
    canEditMinorDetails: false,
    canAddContact: false,
    contacts: people.contacts.map((c) => ({ ...c, canEdit: false, canChangeOwner: false, canArchive: false })),
  }
}

/** Budget tab: no lines added or changed, no approver change, no spend requests decided. */
export function viewOnlyBudget(budget: BudgetDTO): BudgetDTO {
  const line = (l: BudgetDTO['costs'][number]) => ({
    ...l,
    editScope: 'NONE' as const,
    pending: l.pending ? { ...l.pending, canDecide: false } : null,
  })
  return {
    ...budget,
    canSetApprover: false,
    canEditAny: false,
    addTeams: [],
    costs: budget.costs.map(line),
    income: budget.income.map(line),
  }
}

/** Run of show: no rows, what-ifs, first aid contact or lock. Printing stays as it was. */
export function viewOnlyRos(ros: RosDTO): RosDTO {
  return {
    ...ros,
    canEdit: false,
    canLock: false,
    canAddWhatIf: false,
    canEditFirstAid: false,
    whatIfs: ros.whatIfs.map((w) => ({ ...w, canEdit: false })),
  }
}
