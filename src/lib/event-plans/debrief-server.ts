// Event plans, Phase 3: the Debrief tab's loader (SPEC P3-8). Server only, NOT 'use server'.
// Adults on the plan only: an under-18 viewer (or role MINOR) gets null, and under-18 team members' rows are
// never read into the page. No email or phone is in the DTO.
import { prisma } from '@/lib/prisma'
import { loadPeople } from '@/lib/tasks/server'
import { dueKey } from '@/lib/tasks/core'
import { dayKeyInZone, planZone } from './dates'
import { eventDayKey, loadPlanAccess, personRef, planTodayFor } from './server'
import { minorIdsAmong } from './safeguarding-server'
import { getBudgetForViewer } from './budget-server'
import { savedTemplateForPlan } from './saved-templates-server'
import { leftOutAsArchived } from './saved-templates'
import { canEditTeam } from './safeguarding'
import {
  biggestDifferences, canAddLesson, canAnswerTeamDebrief, canCloseDebrief, canEditDebrief, canRemind, canReopenDebrief, canSeeDebrief,
  canSetDebriefDetails, goalsWithResults, latenessStatus, readGoals, readSnapshot,
  type DebriefBudgetLine, type DebriefLessonRow, type DebriefPageDTO, type TeamAnswer,
} from './debrief'
import type { DebriefNumbersDTO, PlanViewer, TeamDebriefAnswerDTO, TeamDebriefDTO } from './types'

/** Registered / attended / under-18s attended, straight from the guest rows (same meaning as guestCounts). */
export async function debriefGuestNumbers(planId: string): Promise<{ registered: number; attended: number; minorsAttended: number }> {
  const [registered, attended, minorsAttended] = await Promise.all([
    prisma.eventGuest.count({ where: { planId, status: 'REGISTERED' } }),
    prisma.eventGuest.count({ where: { planId, status: 'REGISTERED', checkedInAt: { not: null } } }),
    prisma.eventGuest.count({ where: { planId, status: 'REGISTERED', isMinor: true, checkedInAt: { not: null } } }),
  ])
  return { registered, attended, minorsAttended }
}

/** Live numbers for the snapshot (whole plan, every line), whoever asks. Used by closeDebrief. */
export async function liveDebriefNumbers(planId: string) {
  const [guests, lines] = await Promise.all([
    debriefGuestNumbers(planId),
    prisma.planBudgetLine.findMany({ where: { planId, archivedAt: null }, select: { kind: true, plannedCents: true, spentCents: true } }),
  ])
  let plannedCost = 0, actualCost = 0, plannedIncome = 0, actualIncome = 0
  for (const l of lines) {
    if (l.kind === 'COST') {
      plannedCost += l.plannedCents
      actualCost += l.spentCents
    } else {
      plannedIncome += l.plannedCents
      actualIncome += l.spentCents
    }
  }
  return { ...guests, plannedCostCents: plannedCost, actualCostCents: actualCost, plannedIncomeCents: plannedIncome, actualIncomeCents: actualIncome }
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

/**
 * The Debrief page for one adult viewer, plus every name on the plan and its guest list (`names`, for the
 * funders' print to scrub; never sent to the browser by the print page).
 */
export async function getDebriefForViewer(planId: string, viewer: PlanViewer): Promise<{ debrief: DebriefPageDTO; names: string[] } | null> {
  if (viewer.isMinor) return null
  const access = await loadPlanAccess(planId, viewer)
  if (!access || !canSeeDebrief(access.role, viewer.isMinor)) return null
  const { plan, role } = access
  const zone = planZone(plan)
  const today = planTodayFor(plan)
  const eventDay = eventDayKey(plan.event.startDate)
  const isOpen = today >= eventDay
  const passed = today > eventDay || plan.archivedAt !== null

  const [row, milestones, taskRows, decisionRows, decisionsTotal, answerRows, lessonRows, budget, guests, saved, guestNames] = await Promise.all([
    prisma.planDebrief.findUnique({ where: { planId } }),
    prisma.projectMilestone.findMany({ where: { projectId: plan.projectId }, orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }] }),
    prisma.task.findMany({ where: { projectId: plan.projectId }, select: { title: true, planTeamId: true, status: true, archivedAt: true } }),
    prisma.planDecision.findMany({ where: { planId }, orderBy: [{ decidedOn: 'desc' }, { createdAt: 'desc' }], take: 5 }),
    prisma.planDecision.count({ where: { planId } }),
    prisma.planTeamDebrief.findMany({ where: { planId } }),
    prisma.planLesson.findMany({ where: { planId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    getBudgetForViewer(planId, viewer),
    debriefGuestNumbers(planId),
    savedTemplateForPlan(planId),
    prisma.eventGuest.findMany({ where: { planId }, select: { firstName: true, lastName: true } }),
  ])

  const facilitatorId = row?.facilitatorId ?? null
  const closed = row?.closedAt != null
  const teamIds = new Set(plan.teams.map((t) => t.id))
  const allIds = [plan.eventLeadId, plan.safeguardingLeadId, ...plan.teams.flatMap((t) => [t.leadId, ...t.members.map((m) => m.userId)])].filter(
    (x): x is string => Boolean(x)
  )
  const minors = await minorIdsAmong([...allIds, ...answerRows.map((a) => a.userId)])
  const people = await loadPeople([...allIds, facilitatorId, ...decisionRows.map((d) => d.decidedById), ...answerRows.map((a) => a.userId)])
  const ref = (id: string) => personRef(id, people)

  // ---- Numbers (frozen once closed) ----
  const full = budget?.fullView === true
  const snap = closed ? readSnapshot(row?.snapshot) : null
  const live = budget
    ? {
        plannedCost: budget.totals.plannedCents,
        actualCost: budget.totals.spentCents,
        plannedIncome: budget.totals.incomeExpectedCents,
        actualIncome: budget.totals.incomeReceivedCents,
      }
    : null
  const numbers: DebriefNumbersDTO = snap
    ? {
        registered: snap.registered,
        attended: snap.attended,
        minorsAttended: snap.minorsAttended,
        plannedCostCents: full ? snap.plannedCostCents : null,
        actualCostCents: full ? snap.actualCostCents : null,
        plannedIncomeCents: full ? snap.plannedIncomeCents : null,
        actualIncomeCents: full ? snap.actualIncomeCents : null,
        frozen: true,
      }
    : {
        ...guests,
        plannedCostCents: full && live ? live.plannedCost : null,
        actualCostCents: full && live ? live.actualCost : null,
        plannedIncomeCents: full && live ? live.plannedIncome : null,
        actualIncomeCents: full && live ? live.actualIncome : null,
        frozen: false,
      }

  // ---- Budget lines (full budget only) ----
  const toLine = (l: NonNullable<typeof budget>['costs'][number]): DebriefBudgetLine => ({
    id: l.id, kind: l.kind, name: l.name, note: l.note, plannedCents: l.plannedCents, actualCents: l.spentCents, isContingency: l.isContingency,
  })
  const budgetLines =
    full && budget
      ? (() => {
          const costs = budget.costs.map(toLine)
          const income = budget.income.map(toLine)
          return { costs, income, biggest: biggestDifferences([...costs, ...income]) }
        })()
      : null

  // ---- Timeline ----
  const timeline = milestones
    .filter((m) => m.dueDate)
    .map((m) => {
      const due = dueKey(m.dueDate)!
      const doneAt = m.fixedKind === 'RUN_OF_SHOW_LOCK' && plan.runOfShowLockedAt ? plan.runOfShowLockedAt : m.completedAt
      const doneDay = doneAt ? dayKeyInZone(zone, doneAt) : null
      const l = latenessStatus(due, doneDay)
      return { name: m.name, dueDay: due, doneDay, lateDays: l.lateDays, status: l.status }
    })
  const meeting = milestones.find((m) => m.fixedKind === 'DEBRIEF')
  // Tasks archived together with the plan (same timestamp, see leftOutAsArchived) still count (QA N2).
  const live_tasks = taskRows.filter((t) => !leftOutAsArchived(t.archivedAt, plan.archivedAt))

  // ---- Teams ----
  const canEdit = canEditDebrief({ role, viewerId: viewer.userId, facilitatorId, closed })
  const answerDTO = (a: (typeof answerRows)[number], leadId: string): TeamDebriefAnswerDTO => ({
    userId: a.userId,
    name: ref(a.userId).name,
    isLead: a.userId === leadId,
    wentWell: a.wentWell,
    toChange: a.toChange,
    toKeep: a.toKeep,
    numbersNote: a.numbersNote,
    submittedAt: iso(a.submittedAt),
  })
  const mine: Record<string, TeamAnswer | null> = {}
  const teams: TeamDebriefDTO[] = plan.teams.map((t) => {
    const rows = answerRows.filter((a) => a.teamId === t.id && !minors.has(a.userId))
    const leadRow = rows.find((a) => a.userId === t.leadId) ?? null
    const leadSent = Boolean(leadRow?.submittedAt)
    const memberIds = t.members.map((m) => m.userId)
    const canAnswer = canAnswerTeamDebrief({ role, viewerId: viewer.userId, viewerIsMinor: viewer.isMinor, team: { leadId: t.leadId, memberIds }, isOpen, closed })
    if (canAnswer || rows.some((a) => a.userId === viewer.userId)) {
      const own = rows.find((a) => a.userId === viewer.userId)
      mine[t.id] = own
        ? { wentWell: own.wentWell, toChange: own.toChange, toKeep: own.toKeep, numbersNote: own.numbersNote, submittedAt: iso(own.submittedAt) }
        : null
    }
    return {
      teamId: t.id,
      teamName: t.name,
      lead: ref(t.leadId),
      state: leadSent ? 'IN' : 'WAITING',
      leadAnswer: leadRow && leadSent ? answerDTO(leadRow, t.leadId) : null,
      // Other adults' SENT answers only: a draft is seen by its writer alone.
      others: rows.filter((a) => a.userId !== t.leadId && a.submittedAt).map((a) => answerDTO(a, t.leadId)),
      lastReminderAt: iso(leadRow?.lastReminderAt),
      canAnswer,
      canRemind: canRemind({
        canEdit,
        viewerId: viewer.userId,
        leadId: t.leadId,
        askedAt: iso(row?.askedAt),
        leadSent,
        lastReminderDay: leadRow?.lastReminderAt ? dayKeyInZone(zone, leadRow.lastReminderAt) : null,
        todayKey: today,
      }),
    }
  })

  // ---- Lessons ----
  const teamById = new Map(plan.teams.map((t) => [t.id, t]))
  const lessons: DebriefLessonRow[] = lessonRows.map((l) => {
    const team = l.teamId && teamIds.has(l.teamId) ? teamById.get(l.teamId)! : null
    const leadsIt = team?.leadId === viewer.userId
    const editable = !closed && (canEdit || leadsIt)
    return {
      id: l.id,
      text: l.text,
      kind: l.kind,
      teamId: team?.id ?? null,
      teamName: team?.name ?? null,
      taskTitle: l.taskTitle,
      offsetDays: l.offsetDays,
      includeInTemplate: l.includeInTemplate,
      taskId: l.taskId,
      decisionId: l.decisionId,
      canEdit: editable,
      canMakeTask: !closed && l.kind === 'NEW_TASK' && !l.taskId && team !== null && l.offsetDays !== null && canEditTeam(role, viewer.userId, team.leadId),
      canLogDecision:
        !closed && l.kind === 'DECISION' && !l.decisionId && (team ? canEditTeam(role, viewer.userId, team.leadId) : role === 'ADMIN' || role === 'EVENT_LEAD'),
    }
  })
  const lessonTeams = plan.teams
    .filter((t) => canAddLesson({ canEdit, viewerId: viewer.userId, teamLeadId: t.leadId, closed }))
    .map((t) => ({ id: t.id, name: t.name, leadName: ref(t.leadId).name }))

  const adults = Array.from(new Set(allIds))
    .filter((id) => !minors.has(id))
    .map((id) => ({ id, name: ref(id).name }))
    .sort((a, b) => a.name.localeCompare(b.name))

  const debrief: DebriefPageDTO = {
    planId,
    eventName: plan.event.name,
    eventDay,
    eventLead: ref(plan.eventLeadId),
    today,
    viewerId: viewer.userId,
    viewerIsAdmin: role === 'ADMIN',
    isOpen,
    opensOn: eventDay,
    meetingDay: meeting?.dueDate ? dueKey(meeting.dueDate) : null,
    heldOn: row?.heldOn ?? null,
    heldAt: row?.heldAt ?? null,
    facilitator: facilitatorId ? ref(facilitatorId) : null,
    goals: goalsWithResults(readGoals(row?.goals), numbers, plan.guestCapacity),
    numbers,
    decisions: decisionRows.map((d) => ({ id: d.id, decision: d.decision, decidedOn: d.decidedOn, decidedBy: ref(d.decidedById).name })),
    decisionsTotal,
    timeline,
    tasksDone: live_tasks.filter((t) => t.status === 'COMPLETED').length,
    tasksTotal: live_tasks.length,
    tasksClosed: taskRows.length - live_tasks.length,
    teams,
    lessons,
    askedAt: iso(row?.askedAt),
    closedAt: iso(row?.closedAt),
    canEditPlanLevel: canEdit && isOpen,
    canSetDetails: canSetDebriefDetails(role) && !closed,
    canClose: canCloseDebrief({ role, isOpen, closed }),
    canReopen: canReopenDebrief({ role, closed }),
    canAsk: canEdit && isOpen && !row?.askedAt,
    canAddLesson: isOpen && lessonTeams.length > 0,
    canSaveTemplate: role === 'ADMIN' && passed,
    savedTemplate: saved,
    budget: budgetLines,
    mine,
    adults,
    taskTitles: Array.from(new Map(live_tasks.map((t) => [`${t.planTeamId}|${t.title}`, { title: t.title, teamId: t.planTeamId }])).values()),
    lessonTeams,
    templatePreview: null,
  }
  const names = [
    ...Array.from(people.values()).map((p) => p.name),
    ...guestNames.map((g) => `${g.firstName} ${g.lastName}`.trim()),
  ].filter(Boolean)
  return { debrief, names }
}
