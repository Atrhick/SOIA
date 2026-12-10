// Event plans, Phase 2: the Budget tab's loader and its in-app notices. Server only, NOT 'use server'.
// Adults only: an under-18 viewer gets null here and a refusal from every action.
// Rules live in budget.ts (pure, tested).
import { prisma, withPushTag } from '@/lib/prisma'
import { dueKey } from '@/lib/tasks/core'
import { loadPeople } from '@/lib/tasks/server'
import { minorIdsAmong } from './safeguarding-server'
import { eventDayKey, loadPlanAccess, personRef, planToday, type PlanAccess } from './server'
import { planPathFor } from './notify'
import {
  budgetTotals, canDecideRequest, canEditAnyLine, canSetApprover, costLineStatus, eventLengthWords, formatMoney, incomeStatus, incomeType,
  canSeeLine, statusCounts, lineEditScope, myTeamIdsOf, resolveApprover, seesFullBudget, teamsForNewLines,
  type ApproverSource, type BudgetDTO, type BudgetLineDTO, type BudgetPersonRef,
} from './budget'
import type { PlanViewer } from './types'

/** Everyone on the plan: event lead, safeguarding lead, team leads and members. */
export function planPeopleIds(plan: PlanAccess['plan']): string[] {
  const ids = new Set<string>([plan.eventLeadId])
  if (plan.safeguardingLeadId) ids.add(plan.safeguardingLeadId)
  for (const t of plan.teams) {
    ids.add(t.leadId)
    for (const m of t.members) ids.add(m.userId)
  }
  return Array.from(ids)
}

/** The adults on the plan (ids) and the resolved approver. */
export async function planAdultsAndApprover(plan: PlanAccess['plan']): Promise<{
  adultIds: string[]
  approverId: string
  approverSource: ApproverSource
}> {
  const everyone = planPeopleIds(plan)
  const minors = await minorIdsAmong([...everyone, ...(plan.budgetApproverId ? [plan.budgetApproverId] : [])])
  const approver = resolveApprover({
    budgetApproverId: plan.budgetApproverId,
    eventLeadId: plan.eventLeadId,
    teams: plan.teams.map((t) => ({ name: t.name, leadId: t.leadId })),
    minorIds: minors,
  })
  return { adultIds: everyone.filter((id) => !minors.has(id)), approverId: approver.userId, approverSource: approver.source }
}

/** Words of a line's name worth matching against a task title ("AV and sound" -> ["av", "sound"]). */
function keyWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !['and', 'the', 'for', 'of'].includes(w))
}

/**
 * The Budget tab for an adult on the plan; null when the plan isn't theirs (or they're under 18).
 * Overdue-task hints for "At risk": an open, overdue task on the line's team that names the line, else one the
 * line's owner holds on that team.
 */
export async function getBudgetForViewer(planId: string, viewer: PlanViewer): Promise<BudgetDTO | null> {
  if (viewer.isMinor) return null
  const access = await loadPlanAccess(planId, viewer)
  if (!access || access.role === 'MINOR') return null
  const { plan, role } = access
  const today = planToday()

  const [lineRows, contactRows, overdueRows, approverInfo, eventDates] = await Promise.all([
    prisma.planBudgetLine.findMany({
      where: { planId: plan.id, archivedAt: null },
      include: {
        contact: { select: { id: true, name: true, organization: true, role: true } },
        spendRequests: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.planContact.findMany({
      where: { planId: plan.id, kind: 'SPONSOR', archivedAt: null },
      select: { id: true, name: true, organization: true },
      orderBy: [{ organization: 'asc' }, { name: 'asc' }],
    }),
    prisma.task.findMany({
      where: { projectId: plan.projectId, archivedAt: null, status: { not: 'COMPLETED' }, planTeamId: { not: null }, dueDate: { not: null } },
      select: { title: true, planTeamId: true, assigneeId: true, dueDate: true },
      orderBy: { dueDate: 'asc' },
    }),
    planAdultsAndApprover(plan),
    prisma.event.findUnique({ where: { id: plan.eventId }, select: { startDate: true, endDate: true } }),
  ])
  const overdue = overdueRows.filter((t) => {
    const k = dueKey(t.dueDate)
    return k !== null && k < today
  })

  const people = await loadPeople([
    ...approverInfo.adultIds,
    approverInfo.approverId,
    ...lineRows.flatMap((l) => [l.ownerId, ...l.spendRequests.flatMap((r) => [r.requestedById, r.decidedById])]),
  ])
  // Same naming as every plan page: a nameless admin is "Admin team" ("AT"), anyone else nameless "Team member".
  const p = (id: string): BudgetPersonRef => personRef(id, people)
  const teamById = new Map(plan.teams.map((t) => [t.id, t]))
  const approverId = approverInfo.approverId
  const decide = canDecideRequest(role, viewer.userId, approverId)

  const overdueFor = (teamId: string | null, ownerId: string | null, name: string): string | null => {
    if (!teamId) return null
    const mine = overdue.filter((t) => t.planTeamId === teamId)
    const words = keyWords(name)
    const named = mine.find((t) => keyWords(t.title).some((w) => words.includes(w)))
    if (named) return named.title
    return (ownerId && mine.find((t) => t.assigneeId === ownerId)?.title) || null
  }

  const lines: BudgetLineDTO[] = lineRows.map((l) => {
    const team = l.teamId ? teamById.get(l.teamId) ?? null : null
    const pendingRow = l.spendRequests.find((r) => r.status === 'PENDING') ?? null
    const decidedRow = l.spendRequests.find((r) => r.status !== 'PENDING') ?? null
    const st =
      l.kind === 'COST'
        ? costLineStatus({
            plannedCents: l.plannedCents,
            committedCents: l.committedCents,
            isContingency: l.isContingency,
            pendingCommittedCents: pendingRow?.newCommittedCents ?? null,
            overdueTaskTitle: overdueFor(l.teamId, l.ownerId, l.name),
          })
        : { status: 'ON_PLAN' as const, overByCents: 0, reason: null }
    const type = incomeType({ contactId: l.contactId, name: l.name, teamName: team?.name ?? null })
    return {
      id: l.id,
      kind: l.kind,
      name: l.name,
      teamId: team?.id ?? null,
      teamName: team?.name ?? null,
      owner: l.ownerId ? p(l.ownerId) : null,
      contactId: l.contact?.id ?? null,
      contactLabel: l.contact ? l.contact.organization || l.contact.name : null,
      contactRole: l.contact?.role ?? null,
      plannedCents: l.plannedCents,
      committedCents: l.committedCents,
      spentCents: l.spentCents,
      isContingency: l.isContingency,
      note: l.note,
      status: st.status,
      overByCents: st.overByCents,
      statusReason: st.reason,
      pending: pendingRow
        ? {
            id: pendingRow.id,
            newCommittedCents: pendingRow.newCommittedCents,
            overByCents: Math.max(0, pendingRow.newCommittedCents - l.plannedCents),
            reason: pendingRow.reason,
            requestedBy: p(pendingRow.requestedById),
            requestedOn: pendingRow.createdAt.toISOString(),
            canDecide: decide,
          }
        : null,
      lastDecision: decidedRow
        ? {
            status: decidedRow.status as 'APPROVED' | 'DECLINED',
            decidedBy: decidedRow.decidedById ? p(decidedRow.decidedById) : null,
            decidedOn: decidedRow.decidedAt?.toISOString() ?? null,
            note: decidedRow.decisionNote,
          }
        : null,
      incomeType: type,
      incomeStatus: incomeStatus({ plannedCents: l.plannedCents, receivedCents: l.spentCents, type }),
      editScope: lineEditScope({ role, viewerId: viewer.userId, approverId, line: { ownerId: l.ownerId, teamLeadId: team?.leadId ?? null } }),
    }
  })

  // Totals and counts cover every line; only the lines this viewer may see go to the browser.
  const costs = lines.filter((l) => l.kind === 'COST')
  const allIncome = lines.filter((l) => l.kind === 'INCOME')
  const full = seesFullBudget({ role, viewerId: viewer.userId, approverId, teams: plan.teams })
  const myTeamIds = myTeamIdsOf(viewer.userId, plan.teams)
  const visible = (l: BudgetLineDTO) =>
    canSeeLine({ full, viewerId: viewer.userId, myTeamIds, line: { kind: l.kind, teamId: l.teamId, ownerId: l.owner?.id ?? null } })
  const shownCosts = costs.filter(visible)
  const ordered = [...shownCosts.filter((l) => !l.isContingency), ...shownCosts.filter((l) => l.isContingency)]
  const income = allIncome.filter(visible)
  const counts = statusCounts(costs)
  const sumOf = (type: BudgetLineDTO['incomeType']) => allIncome.filter((l) => l.incomeType === type).reduce((n, l) => n + l.plannedCents, 0)

  return {
    planId: plan.id,
    fullView: full,
    costs: ordered,
    income,
    totals: budgetTotals(lines),
    incomeSplit: full ? { sponsorsCents: sumOf('SPONSOR'), ticketsCents: sumOf('TICKETS'), otherCents: sumOf('OTHER') } : null,
    overCount: counts.over,
    atRiskCount: counts.atRisk,
    waitingCount: counts.waiting,
    pendingCount: (full ? lines : [...ordered, ...income]).filter((l) => l.pending).length,
    approver: p(approverId),
    approverSource: approverInfo.approverSource,
    canSetApprover: canSetApprover(role),
    canEditAny: canEditAnyLine(role, viewer.userId, approverId),
    addTeams: teamsForNewLines({ role, viewerId: viewer.userId, approverId, teams: plan.teams }).map((t) => ({ id: t.id, name: t.name })),
    // Owner and approver choices are for full editors only (approver, event lead, admin: all see the full budget).
    adults: full ? approverInfo.adultIds.map(p).sort((a, b) => a.name.localeCompare(b.name)) : [],
    sponsorContacts: (full ? contactRows : []).map((c) => ({ id: c.id, label: c.organization ? `${c.organization} (${c.name})` : c.name })),
    viewerId: viewer.userId,
    eventLength: eventDates
      ? eventLengthWords(plan.kind, eventDayKey(eventDates.startDate), eventDates.endDate ? eventDayKey(eventDates.endDate) : null)
      : null,
  }
}

// ============================================
// Notices (same mechanism as notify.ts: AdminNotification rows, type TASK, pushed by the prisma middleware).
// Each swallows its own errors: a notice must never fail the change that caused it. Never to the actor.
// ============================================

async function notice(
  actorId: string,
  userId: string,
  input: { planId: string; lineId: string; title: string; message: string }
) {
  if (!userId || userId === actorId) return
  try {
    const people = await loadPeople([userId])
    const person = people.get(userId)
    if (!person) return
    await withPushTag(`plan-budget-${input.lineId}`, () =>
      prisma.adminNotification.create({
        data: {
          userId,
          type: 'TASK',
          title: input.title,
          message: input.message,
          entityType: 'PlanBudgetLine',
          entityId: input.lineId,
          actionUrl: `${planPathFor(person, input.planId)}/budget`,
        },
      })
    )
  } catch (error) {
    console.error('Budget notice failed:', error)
  }
}

/** To the approver: "Julio Brombly asks to go +$500 over plan on Venue hire (Leadership Summit 2027)." */
export async function notifySpendRequested(
  actorId: string,
  approverId: string,
  input: { planId: string; lineId: string; lineName: string; eventName: string; requesterName: string; overByCents: number; reason: string }
) {
  await notice(actorId, approverId, {
    planId: input.planId,
    lineId: input.lineId,
    title: 'Spending over a line needs your OK',
    message: `${input.requesterName} asks to go ${formatMoney(input.overByCents, { sign: true })} over plan on ${input.lineName} (${input.eventName}): ${input.reason}`.slice(0, 1000),
  })
}

/** To the person who asked: approved or declined, with the approver's note. */
export async function notifySpendDecided(
  actorId: string,
  requesterId: string,
  input: { planId: string; lineId: string; lineName: string; eventName: string; approved: boolean; overByCents: number; deciderName: string; note: string | null }
) {
  const over = formatMoney(input.overByCents, { sign: true })
  const note = input.note ? ` Note: ${input.note}` : ''
  await notice(actorId, requesterId, {
    planId: input.planId,
    lineId: input.lineId,
    title: input.approved ? 'Your spending request was approved' : 'Your spending request was declined',
    message: (input.approved
      ? `${input.deciderName} approved ${over} over plan for ${input.lineName} (${input.eventName}).${note}`
      : `${input.deciderName} declined ${over} over plan for ${input.lineName} (${input.eventName}). The line keeps its committed figure.${note}`
    ).slice(0, 1000),
  })
}
