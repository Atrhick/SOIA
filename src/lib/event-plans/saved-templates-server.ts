// Event plans, Phase 3: saved templates, server side (SPEC.md P3-9). Server only, NOT 'use server'.
// Loads a plan into the pure TemplateSourcePlan (saved-templates.ts), lists saved templates for the set-up
// picker and the admin page, and hands createPlanRecords a checked template. Callers do the access checks.
import { prisma } from '@/lib/prisma'
import { todayIn } from '@/lib/tasks/core'
import { planZone } from './dates'
import { minorIdsAmong } from './safeguarding-server'
import {
  buildTemplateFromPlan, leftOutAsArchived, parseGoalRows, parseSavedTemplateData, parseSavedTemplateReport, templateToSetup,
  type SavedSetupOption, type ScrubPerson, type TemplateSourcePlan,
} from './saved-templates'
import type { PlanKindValue, SavedTemplateData, SavedTemplateReport } from './types'

// No import from ./server (it imports this file): the event day and today are worked out the same way here.
const eventDayKey = (startDate: Date) => startDate.toISOString().slice(0, 10)
const planTodayFor = (plan: { timeZone: string | null }) => todayIn(planZone(plan), new Date())
const dayOf = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null)

const PROFILE = { select: { firstName: true, lastName: true, phone: true } } as const

/** Names, emails and phones of these users (every profile they have, plus an ambassador's parent). */
async function usersToScrub(ids: string[]): Promise<ScrubPerson[]> {
  const unique = Array.from(new Set(ids.filter(Boolean)))
  if (!unique.length) return []
  const users = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: {
      id: true,
      email: true,
      coachProfile: PROFILE,
      associateProfile: PROFILE,
      ambassadorProfile: { select: { firstName: true, lastName: true, phone: true, parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true } },
    },
  })
  // Under-18s: their first name is scrubbed even when it is an ordinary word (QA N6).
  const minors = await minorIdsAmong(unique)
  const out: ScrubPerson[] = []
  for (const u of users) {
    out.push({ name: null, email: u.email })
    const minor = minors.has(u.id)
    for (const p of [u.coachProfile, u.associateProfile, u.ambassadorProfile]) {
      if (p) out.push({ name: `${p.firstName ?? ''} ${p.lastName ?? ''}`, phone: p.phone, minor })
    }
    const a = u.ambassadorProfile
    if (a && (a.parentFirstName || a.parentLastName || a.parentEmail)) {
      out.push({ name: `${a.parentFirstName ?? ''} ${a.parentLastName ?? ''}`, email: a.parentEmail, phone: a.parentPhone })
    }
  }
  return out
}

export type PlanForTemplate = {
  planId: string
  eventName: string
  eventDay: string
  today: string
  archived: boolean
  debriefClosed: boolean
  source: TemplateSourcePlan
}

/** Everything a saved template is built from, with every person's name to scrub. Null if the plan is gone. */
export async function loadPlanForTemplate(planId: string): Promise<PlanForTemplate | null> {
  const plan = await prisma.eventPlan.findUnique({
    where: { id: planId },
    include: {
      event: { select: { name: true, startDate: true } },
      teams: { include: { members: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
      contacts: { select: { name: true, organization: true, email: true, phone: true, ownerId: true } },
      budgetLines: true,
      runOfShow: true,
      whatIfs: true,
      lessons: true,
      debrief: true,
      decisions: { select: { decidedById: true, createdById: true } },
      guests: { select: { firstName: true, lastName: true, isMinor: true, email: true, phone: true, parentName: true, parentEmail: true, parentPhone: true, pickupName: true, pickupPhone: true } },
    },
  })
  if (!plan) return null
  const [tasks, milestones] = await Promise.all([
    prisma.task.findMany({
      where: { projectId: plan.projectId },
      select: {
        id: true, title: true, description: true, planTeamId: true, dueOffsetDays: true, dueDate: true, archivedAt: true,
        assigneeId: true, createdById: true, assignedById: true, waitingOnUserId: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.projectMilestone.findMany({
      where: { projectId: plan.projectId },
      select: { name: true, dueOffsetDays: true, dueDate: true, planTeamId: true, fixedKind: true },
      orderBy: { createdAt: 'asc' },
    }),
  ])

  const userIds: (string | null | undefined)[] = [
    plan.eventLeadId, plan.safeguardingLeadId, plan.budgetApproverId, plan.runOfShowLockedById, plan.createdById, plan.signupApprovedById,
    ...plan.teams.flatMap((t) => [t.leadId, t.statusSetById, ...t.members.flatMap((m) => [m.userId, m.supervisorId, m.consentRecordedById])]),
    ...plan.contacts.map((c) => c.ownerId),
    ...plan.budgetLines.map((l) => l.ownerId),
    ...plan.runOfShow.map((r) => r.ownerId),
    ...plan.whatIfs.map((w) => w.deciderId),
    ...plan.lessons.map((l) => l.createdById),
    ...plan.decisions.flatMap((d) => [d.decidedById, d.createdById]),
    plan.debrief?.facilitatorId, plan.debrief?.closedById,
    ...tasks.flatMap((t) => [t.assigneeId, t.createdById, t.assignedById, t.waitingOnUserId]),
  ]
  const people: ScrubPerson[] = [
    ...(await usersToScrub(userIds.filter((x): x is string => Boolean(x)))),
    ...plan.contacts.flatMap((c) => [{ name: c.name, email: c.email, phone: c.phone }, { name: c.organization }]),
    ...plan.guests.flatMap((g) => [
      { name: `${g.firstName} ${g.lastName}`, email: g.email, phone: g.phone, minor: g.isMinor },
      { name: g.parentName, email: g.parentEmail, phone: g.parentPhone },
      { name: g.pickupName, phone: g.pickupPhone },
    ]),
    { name: plan.firstAidName, phone: plan.firstAidPhone },
  ]

  const eventDay = eventDayKey(plan.event.startDate)
  const source: TemplateSourcePlan = {
    kind: plan.kind,
    eventDay,
    eventLeadId: plan.eventLeadId,
    safeguardingLeadId: plan.safeguardingLeadId,
    teams: plan.teams.map((t, i) => ({
      id: t.id, name: t.name, owns: t.owns, doesntOwn: t.doesntOwn, adultsOnly: t.adultsOnly, handlesGuests: t.handlesGuests, leadId: t.leadId, sortOrder: i,
    })),
    tasks: tasks.map((t) => ({
      id: t.id, title: t.title, description: t.description, teamId: t.planTeamId, dueOffsetDays: t.dueOffsetDays, dueDay: dayOf(t.dueDate), archived: leftOutAsArchived(t.archivedAt, plan.archivedAt),
    })),
    milestones: milestones.map((m) => ({ name: m.name, dueOffsetDays: m.dueOffsetDays, dueDay: dayOf(m.dueDate), teamId: m.planTeamId, fixedKind: m.fixedKind })),
    runOfShow: plan.runOfShow.map((r) => ({
      day: r.day, startTime: r.startTime, minutes: r.minutes, title: r.title, place: r.place, notes: r.notes, audiences: r.audiences, ownerId: r.ownerId,
      sortOrder: r.sortOrder, archived: leftOutAsArchived(r.archivedAt, plan.archivedAt),
    })),
    whatIfs: plan.whatIfs.map((w) => ({ situation: w.situation, response: w.response, deciderId: w.deciderId, sortOrder: w.sortOrder })),
    budgetLines: plan.budgetLines.map((l) => ({
      kind: l.kind, name: l.name, teamId: l.teamId, isContingency: l.isContingency, plannedCents: l.plannedCents, contactId: l.contactId, sortOrder: l.sortOrder,
      archived: leftOutAsArchived(l.archivedAt, plan.archivedAt),
    })),
    lessons: plan.lessons.map((l) => ({
      text: l.text, kind: l.kind, teamId: l.teamId, taskTitle: l.taskTitle, offsetDays: l.offsetDays, includeInTemplate: l.includeInTemplate, taskId: l.taskId,
      sortOrder: l.sortOrder,
    })),
    goals: parseGoalRows(plan.debrief?.goals),
    people,
  }
  return {
    planId: plan.id,
    eventName: plan.event.name,
    eventDay,
    today: planTodayFor(plan),
    archived: plan.archivedAt !== null,
    debriefClosed: Boolean(plan.debrief?.closedAt),
    source,
  }
}

/** The counts for the Save as template panel ("What's copied"), from the real data. */
export async function templatePreviewCounts(
  planId: string
): Promise<{ teams: number; tasks: number; milestones: number; rosRows: number; whatIfs: number; lessons: number }> {
  const loaded = await loadPlanForTemplate(planId)
  if (!loaded) return { teams: 0, tasks: 0, milestones: 0, rosRows: 0, whatIfs: 0, lessons: 0 }
  const built = buildTemplateFromPlan(loaded.source, { keepAmounts: false, attachReport: false })
  return {
    teams: built.counts.teams,
    tasks: built.counts.tasks,
    milestones: built.counts.milestones,
    rosRows: built.counts.rosRows,
    whatIfs: built.counts.whatIfs,
    lessons: built.lessonsUsed,
  }
}

/** The set-up picker's "Saved" group: templates not archived, newest first. Rows whose data fails the check are skipped. */
export async function listSavedTemplates(): Promise<SavedSetupOption[]> {
  const rows = await prisma.planSavedTemplate.findMany({
    where: { archivedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 100,
  })
  const out: SavedSetupOption[] = []
  for (const r of rows) {
    const data = parseSavedTemplateData(r.data)
    if (!data) continue
    out.push(templateToSetup({ id: r.id, name: r.name, fromEventName: r.fromEventName, fromEventDay: r.fromEventDay, savedOn: dayOf(r.createdAt)!, data }))
  }
  return out
}

export type SavedTemplateAdminRow = {
  id: string
  name: string
  kind: PlanKindValue
  fromEventName: string
  fromEventDay: string
  fromPlanId: string | null
  savedOn: string
  archivedOn: string | null
  teamCount: number
  taskCount: number
  milestoneCount: number
  /** null when the stored data fails the check (shown as "can't be read"). */
  data: SavedTemplateData | null
  report: SavedTemplateReport | null
}

/** /admin/plans/templates: every saved template, archived ones last. */
export async function listSavedTemplatesForAdmin(): Promise<SavedTemplateAdminRow[]> {
  const rows = await prisma.planSavedTemplate.findMany({ orderBy: [{ createdAt: 'desc' }], take: 200 })
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      fromEventName: r.fromEventName,
      fromEventDay: r.fromEventDay,
      fromPlanId: r.fromPlanId,
      savedOn: dayOf(r.createdAt)!,
      archivedOn: dayOf(r.archivedAt),
      teamCount: r.teamCount,
      taskCount: r.taskCount,
      milestoneCount: r.milestoneCount,
      data: parseSavedTemplateData(r.data),
      report: parseSavedTemplateReport(r.report),
    }))
    .sort((a, b) => Number(a.archivedOn !== null) - Number(b.archivedOn !== null))
}

/** The plan's newest saved template that isn't archived (the Debrief panel shows "Saved as ..."). */
export async function savedTemplateForPlan(planId: string): Promise<{ id: string; name: string } | null> {
  return prisma.planSavedTemplate.findFirst({
    where: { fromPlanId: planId, archivedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, name: true },
  })
}

/**
 * For createPlanRecords: the saved template, checked. Saved templates are admins only, so the creator must hold
 * ADMIN (checked against the DB, never the browser). Throws with a message the caller can show.
 */
export async function savedTemplateForCreate(templateId: string, createdById: string): Promise<{ id: string; kind: PlanKindValue; data: SavedTemplateData }> {
  const user = await prisma.user.findUnique({ where: { id: createdById }, select: { role: true, extraRoles: true } })
  if (!user || ![user.role, ...user.extraRoles].some((r) => r === 'ADMIN')) throw new Error('Only admins can use a saved template.')
  const row = await prisma.planSavedTemplate.findUnique({ where: { id: templateId }, select: { id: true, kind: true, data: true, archivedAt: true } })
  if (!row || row.archivedAt) throw new Error('That saved template is not available. Pick another template.')
  const data = parseSavedTemplateData(row.data)
  if (!data) throw new Error('That saved template can’t be read. Pick another template.')
  return { id: row.id, kind: data.kind, data }
}
