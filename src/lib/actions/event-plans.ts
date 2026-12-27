'use server'

// Event plans: every change to a plan. Spec: docs/conference-planning/SPEC.md, contract: BUILD-PHASE1.md.
// Each action: Zod, auth() via planViewerFromSession, the EVENT_PLANNING flag, the plan permission, the
// safeguarding checks (safeguarding.ts), a channel sync after membership or lead changes, an audit row,
// revalidatePath. Nobody viewing as someone else can change anything, and under-18s change plans only
// through their own tasks (src/lib/actions/tasks.ts).

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { formatDueDay, statusChange, type TaskGroup } from '@/lib/tasks/core'
import { createTaskNotice, displayName, fromLabel, linkedFor, loadPeople, notifyAssigned, releaseWaitingOn } from '@/lib/tasks/server'
import { isValidTimeZone } from '@/lib/get-involved/time-zones'
import { canCommentOnPlanTask, planCommentRecipients, type PlanTaskCommentDTO } from '@/lib/event-plans/comments'
import { datedTemplatePicks, suggestedTasksFor } from '@/lib/event-plans/templates'
import {
  MINOR_BLOCKER_MOVE, NEEDS_SUPERVISOR, SUPERVISOR_MUST_BE_ADULT, canEditMinorDayDetails, canEditTeam, checkAddMember, checkLead, checkMinorBlocker,
  stripContactText, teamChannelMembersFor,
} from '@/lib/event-plans/safeguarding'
import { minorIdsAmong, syncPlanChannel } from '@/lib/event-plans/safeguarding-server'
import { sameTeamName } from '@/lib/event-plans/plan-admin'
import {
  createPlanRecords, eventDayKey, eventPlanningOn, loadPlanAccess, minutesNowIn, movePlanDates, planToday, planViewerFromSession, startDateOnDay,
  type PlanAccess,
} from '@/lib/event-plans/server'
import { dueFromOffset, keyToDate, planZone } from '@/lib/event-plans/dates'
import { decisionsForPost, nextCheckIn, suggestStatus } from '@/lib/event-plans/status'
import { notifyAddedToTeam, notifyBlockerDone, notifyPlanTaskAssigned } from '@/lib/event-plans/notify'
import type { ActionResult, PlanKindValue, PlanViewer, PlanViewerRole } from '@/lib/event-plans/types'
// P3-14 (COACH-EVENTS): coaches plan their own events; approved safeguarding leads; under-18s need one first.
import { canPlanEvent, checkSafeguardingLeadChoice, isCoachEvent } from '@/lib/event-plans/coach-events'
import { checkCoachPeople, coachEventsOn, minorsAllowedOnPlan, safeguardingCandidate } from '@/lib/event-plans/coach-events-server'

// ============================================
// Shared
// ============================================

const id = z.string().min(1).max(64)
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
const offset = z.number().int().min(-730, 'Pick a date within two years of the event').max(365, 'Pick a date within a year after the event')
const shortText = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters`)

const NOT_FOUND = 'That plan is not available. Reload the page and try again.'
const NO_RIGHTS = 'You can’t change this part of the plan.'

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

function revalidate() {
  revalidatePath('/admin/plans', 'layout')
  revalidatePath('/coach/plans', 'layout')
  revalidatePath('/ambassador/plans', 'layout')
}

type Gate = { ok: true; viewer: PlanViewer } | { ok: false; error: string }

/** Flag on, signed in, not viewing as someone, an adult. */
async function gate(): Promise<Gate> {
  { const paused = await refuseIfPaused(); if (paused) return fail(paused) } // Pause (Release 3)
  if (!(await eventPlanningOn())) return fail('Event plans are turned off.')
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  if (viewer.isImpersonating) return fail('Not available while viewing as another user')
  if (viewer.isMinor) return fail(NO_RIGHTS)
  return { ok: true, viewer }
}

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): { ok: true; data: z.infer<T> } | { ok: false; error: string } {
  const r = schema.safeParse(input)
  if (!r.success) return fail(r.error.issues[0]?.message ?? 'Invalid input')
  return { ok: true, data: r.data }
}

function canEditPlan(role: PlanViewerRole) {
  return role === 'ADMIN' || role === 'EVENT_LEAD'
}

async function audit(userId: string, action: string, entityType: string, entityId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { userId, action, entityType, entityId, details: JSON.stringify(details) } })
}

/** Active logins holding ADMIN, COACH or AMBASSADOR. Error text or null. */
async function checkActive(ids: string[]): Promise<string | null> {
  const unique = Array.from(new Set(ids.filter(Boolean)))
  if (!unique.length) return null
  const users = await prisma.user.findMany({ where: { id: { in: unique }, status: 'ACTIVE' }, select: { id: true, role: true, extraRoles: true } })
  const ok = users.filter((u) => [u.role, ...u.extraRoles].some((r) => r === 'ADMIN' || r === 'COACH' || r === 'AMBASSADOR'))
  return ok.length === unique.length ? null : 'Pick someone with an active account.'
}

async function isMinorId(userId: string): Promise<boolean> {
  return (await minorIdsAmong([userId])).has(userId)
}

/** Would this team's channel still be safe with these members? Error text or null. */
async function teamChannelCheck(memberIds: string[], leadId: string, safeguardingLeadId: string | null): Promise<string | null> {
  const minors = await minorIdsAmong([...memberIds, leadId, ...(safeguardingLeadId ? [safeguardingLeadId] : [])])
  return teamChannelMembersFor({ teamMemberIds: memberIds, leadId, minorIds: Array.from(minors), safeguardingLeadId }).error
}

/** Sync the plan and team channels; a failure is reported but never undoes the saved change. */
async function sync(planId: string): Promise<string | null> {
  try {
    const r = await syncPlanChannel(planId)
    return r.ok ? null : r.error
  } catch (error) {
    console.error('Plan channel sync failed:', error)
    return 'Saved, but the team channels could not be updated. Try again in a moment.'
  }
}

async function planAccess(viewer: PlanViewer, planId: string): Promise<PlanAccess | null> {
  return loadPlanAccess(planId, viewer)
}

/** The plan access for a team id. */
async function teamAccess(viewer: PlanViewer, teamId: string) {
  const team = await prisma.planTeam.findUnique({ where: { id: teamId }, select: { planId: true } })
  if (!team) return null
  const access = await planAccess(viewer, team.planId)
  if (!access) return null
  const t = access.plan.teams.find((x) => x.id === teamId)
  if (!t) return null
  return { ...access, team: t }
}

/** Everyone on the plan: leads, members, event lead, safeguarding lead. */
function planPeople(plan: PlanAccess['plan']): Set<string> {
  const ids = new Set<string>([plan.eventLeadId])
  if (plan.safeguardingLeadId) ids.add(plan.safeguardingLeadId)
  for (const t of plan.teams) {
    ids.add(t.leadId)
    for (const m of t.members) ids.add(m.userId)
  }
  return ids
}

/** A team's people for the under-18 "waiting on" rule: its lead, its members and the plan's safeguarding lead. */
function teamPeopleIds(plan: PlanAccess['plan'], teamId: string | null): string[] {
  const team = teamId ? plan.teams.find((t) => t.id === teamId) : undefined
  if (!team) return []
  return [team.leadId, ...team.members.map((m) => m.userId), ...(plan.safeguardingLeadId ? [plan.safeguardingLeadId] : [])]
}

/**
 * Safeguarding: may a task owned by `ownerId`, in team `teamId`, wait on this task / person? An under-18's
 * task waits only on its own team's tasks and people (checkMinorBlocker). Error text or null.
 */
async function minorBlockerError(
  plan: PlanAccess['plan'],
  ownerId: string | null,
  teamId: string | null,
  waitingOnTaskId: string | null,
  waitingOnUserId: string | null
): Promise<string | null> {
  if (!ownerId || (!waitingOnTaskId && !waitingOnUserId)) return null
  if (!(await isMinorId(ownerId))) return null
  const blocker = waitingOnTaskId
    ? await prisma.task.findUnique({ where: { id: waitingOnTaskId }, select: { planTeamId: true } })
    : null
  return checkMinorBlocker({
    ownerIsMinor: true,
    taskTeamId: teamId,
    blockerTeamId: waitingOnTaskId ? blocker?.planTeamId ?? null : undefined,
    waitingOnUserId,
    teamPeopleIds: teamPeopleIds(plan, teamId),
  })
}

// ============================================
// Plan
// ============================================

const createSchema = z.object({
  eventId: id,
  kind: z.enum(['CONFERENCE', 'MEETING', 'BLANK']),
  eventLeadId: id,
  safeguardingLeadId: id.nullable(),
  teams: z.array(z.object({ key: z.string().min(1).max(40), include: z.boolean(), leadId: z.string().max(64) })).max(20),
  timeZone: z.string().max(64).refine(isValidTimeZone, 'Pick a time zone from the list').nullable().optional(),
  // Phase 3: build from a saved template (admins only: createPlanRecords re-checks the creator against the DB).
  savedTemplateId: id.nullable().optional(),
})

export async function createPlanFromEvent(input: unknown): Promise<ActionResult<{ planId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  // P3-14: admins plan any event; a coach (in the coach view) only their own coach event, with
  // "Available to Coaches" on. Ambassadors never. Checked again once the event is read from the database.
  if (!g.viewer.isAdmin && g.viewer.roleView !== 'COACH') return fail('Only admins and coaches can create a plan.')
  const p = parse(createSchema, input)
  if (!p.ok) return p
  const d = p.data
  // Saved templates stay admin-only.
  if (!g.viewer.isAdmin && (d as { savedTemplateId?: string | null }).savedTemplateId) return fail('Saved templates are for admins only.')
  const included = d.teams.filter((t) => t.include)
  if (included.some((t) => !t.leadId)) return fail('Pick a lead for every team you include.')

  const event = await prisma.event.findUnique({
    where: { id: d.eventId },
    select: { id: true, startDate: true, coachUserId: true, plan: { select: { id: true } } },
  })
  if (!event) return fail('That event is not available. Reload the page and try again.')
  const mayPlan = canPlanEvent({
    isAdmin: g.viewer.isAdmin,
    isCoach: g.viewer.roleView === 'COACH',
    viewerId: g.viewer.userId,
    coachUserId: event.coachUserId,
    coachEventsOn: g.viewer.isAdmin ? true : await coachEventsOn(),
  })
  if (!mayPlan) return fail('That event is not available. Reload the page and try again.')
  if (event.plan) return fail('This event already has a plan.')
  // No plans for an event whose day has passed (in the plan's zone): every task would start overdue.
  if (eventDayKey(event.startDate) < planToday(new Date(), planZone({ timeZone: d.timeZone ?? null }))) {
    return fail("This event has already happened, so it can't have a plan. If it is happening again, change the event's date first.")
  }

  const leadIds = [d.eventLeadId, ...(d.safeguardingLeadId ? [d.safeguardingLeadId] : []), ...included.map((t) => t.leadId)]
  const inactive = await checkActive(leadIds)
  if (inactive) return fail(inactive)
  const minors = await minorIdsAmong(leadIds)
  const leadError =
    checkLead({ isMinor: minors.has(d.eventLeadId) }, 'event') ??
    (d.safeguardingLeadId ? checkLead({ isMinor: minors.has(d.safeguardingLeadId) }, 'safeguarding') : null) ??
    included.map((t) => checkLead({ isMinor: minors.has(t.leadId) })).find((e) => e) ??
    null
  if (leadError) return fail(leadError)
  // P3-14: an approved safeguarding lead on a coach event, or whenever a non-admin chooses.
  if (d.safeguardingLeadId) {
    const candidate = await safeguardingCandidate(d.safeguardingLeadId)
    if (!candidate) return fail('Pick someone with an active account.')
    const sgError = checkSafeguardingLeadChoice({ candidate, coachEvent: isCoachEvent(event), setterIsAdmin: g.viewer.isAdmin })
    if (sgError) return fail(sgError)
  }
  // P3-14: on a coach event, the event lead and team leads come from the coach's own people.
  const peopleError = await checkCoachPeople(event.coachUserId, [d.eventLeadId, ...included.map((t) => t.leadId)])
  if (peopleError) return fail(peopleError)

  try {
    const { planId } = await createPlanRecords({ ...d, createdById: g.viewer.userId })
    revalidate()
    revalidatePath('/admin/events')
    return { ok: true, data: { planId } }
  } catch (error) {
    console.error('Create plan failed:', error)
    return fail(error instanceof Error && /already has a plan/.test(error.message) ? 'This event already has a plan.' : 'The plan could not be created. Try again.')
  }
}

const updatePlanSchema = z.object({
  planId: id,
  eventLeadId: id.optional(),
  safeguardingLeadId: id.nullable().optional(),
  checkInWeekday: z.number().int().min(0).max(6).optional(),
  checkInTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time').optional(),
  checkInLink: z.union([z.string().trim().url('Enter a full link, starting with https://').max(500), z.literal(''), z.null()]).optional(),
  timeZone: z.string().max(64).refine(isValidTimeZone, 'Pick a time zone from the list').optional(),
})

export async function updatePlan(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(updatePlanSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await planAccess(g.viewer, d.planId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role } = access
  if (!canEditPlan(role)) return fail(NO_RIGHTS)

  const leadsChanged =
    (d.eventLeadId !== undefined && d.eventLeadId !== plan.eventLeadId) ||
    (d.safeguardingLeadId !== undefined && d.safeguardingLeadId !== plan.safeguardingLeadId)
  if (d.eventLeadId !== undefined && d.eventLeadId !== plan.eventLeadId) {
    const inactive = await checkActive([d.eventLeadId])
    if (inactive) return fail(inactive)
    const e = checkLead({ isMinor: await isMinorId(d.eventLeadId) }, 'event')
    if (e) return fail(e)
    // P3-14: on a coach event, from the coach's own people or someone already on the plan.
    const pe = await checkCoachPeople(plan.event.coachUserId, [d.eventLeadId], Array.from(planPeople(plan)))
    if (pe) return fail(pe)
  }
  if (d.safeguardingLeadId !== undefined && d.safeguardingLeadId !== plan.safeguardingLeadId) {
    if (d.safeguardingLeadId) {
      const inactive = await checkActive([d.safeguardingLeadId])
      if (inactive) return fail(inactive)
      const e = checkLead({ isMinor: await isMinorId(d.safeguardingLeadId) }, 'safeguarding')
      if (e) return fail(e)
      // P3-14: approved leads only on a coach event, and whenever a non-admin chooses.
      const candidate = await safeguardingCandidate(d.safeguardingLeadId)
      if (!candidate) return fail('Pick someone with an active account.')
      const sg = checkSafeguardingLeadChoice({ candidate, coachEvent: isCoachEvent(plan.event), setterIsAdmin: g.viewer.isAdmin })
      if (sg) return fail(sg)
    }
    // Every team with an under-18 must still have a safe channel.
    for (const t of plan.teams) {
      const e = await teamChannelCheck(t.members.map((m) => m.userId), t.leadId, d.safeguardingLeadId)
      if (e) return fail(d.safeguardingLeadId ? e : 'Someone under 18 is on this plan, so it needs a safeguarding lead.')
    }
  }

  await prisma.eventPlan.update({
    where: { id: plan.id },
    data: {
      eventLeadId: d.eventLeadId,
      safeguardingLeadId: d.safeguardingLeadId,
      checkInWeekday: d.checkInWeekday,
      checkInTime: d.checkInTime,
      checkInLink: d.checkInLink === undefined ? undefined : d.checkInLink || null,
      timeZone: d.timeZone,
    },
  })
  await audit(g.viewer.userId, 'PLAN_UPDATED', 'EventPlan', plan.id, { fields: Object.keys(d).filter((k) => k !== 'planId') })
  const syncError = leadsChanged ? await sync(plan.id) : null
  revalidate()
  return syncError ? fail(syncError) : { ok: true }
}

const ARCHIVED = 'This plan is archived. Restore it first.'

function revalidateTaskLists() {
  revalidatePath('/admin/tasks')
  revalidatePath('/admin/my-tasks')
  revalidatePath('/coach/tasks')
  revalidatePath('/ambassador/tasks')
}

/**
 * Archive a plan (admins only). The plan leaves every list and menu, and only admins can still open it. Its
 * event is not changed. Its tasks are archived with one timestamp (so they leave My tasks and a restore brings
 * back exactly those), its Project is archived, and its channels keep only the admins in them, renamed
 * "Archived: ..." (syncPlanChannel). Audit PLAN_ARCHIVED.
 */
export async function archivePlan(planId: unknown): Promise<ActionResult<{ tasks: number }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(id, planId)
  if (!p.ok) return p
  if (!g.viewer.isAdmin) return fail('Only admins can archive a plan.')
  const access = await planAccess(g.viewer, p.data)
  if (!access) return fail(NOT_FOUND)
  const { plan } = access
  if (plan.archivedAt) return fail('This plan is already archived.')
  const at = new Date()
  const tasks = await prisma.$transaction(async (tx) => {
    const claimed = await tx.eventPlan.updateMany({ where: { id: plan.id, archivedAt: null }, data: { archivedAt: at } })
    if (claimed.count === 0) return null
    const t = await tx.task.updateMany({ where: { projectId: plan.projectId, archivedAt: null }, data: { archivedAt: at } })
    await tx.project.updateMany({ where: { id: plan.projectId, archivedAt: null }, data: { archivedAt: at } })
    await tx.auditLog.create({
      data: {
        userId: g.viewer.userId,
        action: 'PLAN_ARCHIVED',
        entityType: 'EventPlan',
        entityId: plan.id,
        details: JSON.stringify({ eventId: plan.eventId, tasksArchived: t.count }),
      },
    })
    return t.count
  })
  if (tasks === null) return fail('This plan is already archived.')
  const syncError = await sync(plan.id)
  revalidate()
  revalidateTaskLists()
  revalidatePath('/admin/events')
  return syncError ? fail(`The plan is archived, but its channels were not closed: ${syncError}`) : { ok: true, data: { tasks } }
}

/**
 * Restore an archived plan (admins only): clears archivedAt, brings back the tasks and Project archived with
 * it (same timestamp; tasks deleted before the archive stay deleted) and rebuilds the channels. Audit PLAN_RESTORED.
 */
export async function restorePlan(planId: unknown): Promise<ActionResult<{ tasks: number }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(id, planId)
  if (!p.ok) return p
  if (!g.viewer.isAdmin) return fail('Only admins can restore a plan.')
  const access = await planAccess(g.viewer, p.data)
  if (!access) return fail(NOT_FOUND)
  const { plan } = access
  const at = plan.archivedAt
  if (!at) return fail('This plan is not archived.')
  const tasks = await prisma.$transaction(async (tx) => {
    const claimed = await tx.eventPlan.updateMany({ where: { id: plan.id, archivedAt: at }, data: { archivedAt: null } })
    if (claimed.count === 0) return null
    const t = await tx.task.updateMany({ where: { projectId: plan.projectId, archivedAt: at }, data: { archivedAt: null } })
    await tx.project.updateMany({ where: { id: plan.projectId, archivedAt: at }, data: { archivedAt: null } })
    await tx.auditLog.create({
      data: {
        userId: g.viewer.userId,
        action: 'PLAN_RESTORED',
        entityType: 'EventPlan',
        entityId: plan.id,
        details: JSON.stringify({ eventId: plan.eventId, tasksRestored: t.count }),
      },
    })
    return t.count
  })
  if (tasks === null) return fail('This plan was changed by someone else. Reload the page and try again.')
  const syncError = await sync(plan.id)
  revalidate()
  revalidateTaskLists()
  revalidatePath('/admin/events')
  return syncError ? fail(`The plan is restored, but its channels were not rebuilt: ${syncError}`) : { ok: true, data: { tasks } }
}

// ============================================
// Teams
// ============================================

const addTeamSchema = z.object({
  planId: id,
  name: z.string().trim().min(1, 'Give the team a name').max(80, 'Keep the name under 80 characters'),
  owns: shortText(500).optional(),
  doesntOwn: shortText(500).optional(),
  leadId: id,
  adultsOnly: z.boolean().optional(),
})

export async function addTeam(input: unknown): Promise<ActionResult<{ teamId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(addTeamSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await planAccess(g.viewer, d.planId)
  if (!access) return fail(NOT_FOUND)
  if (!canEditPlan(access.role)) return fail(NO_RIGHTS)
  if (access.plan.archivedAt) return fail(ARCHIVED)
  if (sameTeamName(d.name, access.plan.teams.map((t) => t.name))) return fail(`There is already a team called "${d.name}" on this plan.`)
  const inactive = await checkActive([d.leadId])
  if (inactive) return fail(inactive)
  const e = checkLead({ isMinor: await isMinorId(d.leadId) })
  if (e) return fail(e)
  // P3-14: on a coach event, the lead comes from the coach's own people or is already on the plan.
  const pe = await checkCoachPeople(access.plan.event.coachUserId, [d.leadId], Array.from(planPeople(access.plan)))
  if (pe) return fail(pe)

  const sortOrder = access.plan.teams.reduce((n, t) => Math.max(n, t.sortOrder + 1), 0)
  const team = await prisma.planTeam.create({
    data: {
      planId: access.plan.id,
      name: d.name,
      owns: d.owns || null,
      doesntOwn: d.doesntOwn || null,
      leadId: d.leadId,
      adultsOnly: d.adultsOnly ?? false,
      sortOrder,
      members: { create: [{ userId: d.leadId }] },
    },
    select: { id: true },
  })
  await audit(g.viewer.userId, 'PLAN_TEAM_ADDED', 'PlanTeam', team.id, { planId: access.plan.id, name: d.name, leadId: d.leadId })
  const syncError = await sync(access.plan.id)
  await notifyAddedToTeam(g.viewer.userId, d.leadId, { planId: access.plan.id, teamId: team.id, teamName: d.name, eventName: access.plan.event.name, asLead: true })
  revalidate()
  return syncError ? fail(syncError) : { ok: true, data: { teamId: team.id } }
}

const updateTeamSchema = z.object({
  teamId: id,
  name: z.string().trim().min(1, 'Give the team a name').max(80, 'Keep the name under 80 characters').optional(),
  owns: shortText(500).optional(),
  doesntOwn: shortText(500).optional(),
  leadId: id.optional(),
  adultsOnly: z.boolean().optional(),
})

export async function updateTeam(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(updateTeamSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await teamAccess(g.viewer, d.teamId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role, team } = access
  if (!canEditTeam(role, g.viewer.userId, team.leadId)) return fail(NO_RIGHTS)

  if (plan.archivedAt) return fail(ARCHIVED)
  const renamed = d.name !== undefined && d.name !== team.name
  if (renamed && sameTeamName(d.name!, plan.teams.filter((t) => t.id !== team.id).map((t) => t.name))) {
    return fail(`There is already a team called "${d.name}" on this plan.`)
  }
  if (d.adultsOnly !== undefined && d.adultsOnly !== team.adultsOnly && !canEditPlan(role)) {
    return fail('Only the event lead or an admin can change who may join a team.')
  }
  const newLead = d.leadId !== undefined && d.leadId !== team.leadId ? d.leadId : null
  if (newLead) {
    if (!canEditPlan(role)) return fail('Only the event lead or an admin can change a team lead.')
    const inactive = await checkActive([newLead])
    if (inactive) return fail(inactive)
    const e = checkLead({ isMinor: await isMinorId(newLead) })
    if (e) return fail(e)
    // P3-14: on a coach event, the lead comes from the coach's own people or is already on the plan.
    const pe = await checkCoachPeople(plan.event.coachUserId, [newLead], Array.from(planPeople(plan)))
    if (pe) return fail(pe)
    const ids = Array.from(new Set([...team.members.map((m) => m.userId), newLead]))
    const ch = await teamChannelCheck(ids, newLead, plan.safeguardingLeadId)
    if (ch) return fail(ch)
  }
  if (d.adultsOnly === true && !team.adultsOnly) {
    const minors = await minorIdsAmong(team.members.map((m) => m.userId))
    if (minors.size) return fail('Someone under 18 is on this team. Move them to another team before making it adults only.')
  }

  await prisma.$transaction(async (tx) => {
    await tx.planTeam.update({
      where: { id: team.id },
      data: {
        name: d.name,
        owns: d.owns === undefined ? undefined : d.owns || null,
        doesntOwn: d.doesntOwn === undefined ? undefined : d.doesntOwn || null,
        leadId: newLead ?? undefined,
        adultsOnly: d.adultsOnly,
      },
    })
    if (newLead) {
      await tx.planTeamMember.upsert({
        where: { teamId_userId: { teamId: team.id, userId: newLead } },
        create: { teamId: team.id, userId: newLead },
        update: {},
      })
    }
    await tx.auditLog.create({
      data: {
        userId: g.viewer.userId,
        action: 'PLAN_TEAM_UPDATED',
        entityType: 'PlanTeam',
        entityId: team.id,
        details: JSON.stringify({ fields: Object.keys(d).filter((k) => k !== 'teamId'), leadFrom: newLead ? team.leadId : undefined, leadTo: newLead ?? undefined }),
      },
    })
  })
  // A new lead changes the members; a new name renames the team channel.
  const syncError = newLead || renamed ? await sync(plan.id) : null
  if (newLead) {
    await notifyAddedToTeam(g.viewer.userId, newLead, { planId: plan.id, teamId: team.id, teamName: d.name ?? team.name, eventName: plan.event.name, asLead: true })
  }
  revalidate()
  return syncError ? fail(syncError) : { ok: true }
}

const addMemberSchema = z.object({
  teamId: id,
  userId: id,
  supervisorId: id.nullable().optional(),
  consentOnFile: z.boolean().optional(),
  dayRole: shortText(200).nullable().optional(),
})

export async function addTeamMember(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(addMemberSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await teamAccess(g.viewer, d.teamId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role, team } = access
  if (!canEditTeam(role, g.viewer.userId, team.leadId)) return fail(NO_RIGHTS)
  if (team.members.some((m) => m.userId === d.userId)) return fail('They are already on this team.')
  const inactive = await checkActive([d.userId, ...(d.supervisorId ? [d.supervisorId] : [])])
  if (inactive) return fail(inactive)

  // P3-14: on a coach event, members and supervisors come from the coach's own people or are already on the plan.
  const pe = await checkCoachPeople(plan.event.coachUserId, [d.userId, d.supervisorId], Array.from(planPeople(plan)))
  if (pe) return fail(pe)

  const minors = await minorIdsAmong([d.userId, ...(d.supervisorId ? [d.supervisorId] : [])])
  const personIsMinor = minors.has(d.userId)
  // P3-14: no under-18 joins until the plan has a safeguarding lead (an approved one on a coach event).
  if (personIsMinor) {
    const minorsError = await minorsAllowedOnPlan(plan.id)
    if (minorsError) return fail(minorsError)
  }
  const e = checkAddMember({
    teamAdultsOnly: team.adultsOnly,
    personIsMinor,
    supervisorId: d.supervisorId ?? null,
    supervisorIsMinor: d.supervisorId ? minors.has(d.supervisorId) : false,
    safeguardingLeadId: plan.safeguardingLeadId,
  })
  if (e) return fail(e)
  if (personIsMinor) {
    const ch = await teamChannelCheck([...team.members.map((m) => m.userId), d.userId], team.leadId, plan.safeguardingLeadId)
    if (ch) return fail(ch)
  }

  try {
    await prisma.planTeamMember.create({
      data: {
        teamId: team.id,
        userId: d.userId,
        supervisorId: personIsMinor ? d.supervisorId ?? null : null,
        consentOnFile: personIsMinor ? d.consentOnFile ?? false : false,
        consentRecordedAt: personIsMinor && d.consentOnFile ? new Date() : null,
        consentRecordedById: personIsMinor && d.consentOnFile ? g.viewer.userId : null,
        dayRole: d.dayRole || null,
      },
    })
  } catch {
    return fail('They are already on this team.')
  }
  await audit(g.viewer.userId, 'PLAN_MEMBER_ADDED', 'PlanTeam', team.id, { userId: d.userId, minor: personIsMinor })
  const syncError = await sync(plan.id)
  await notifyAddedToTeam(g.viewer.userId, d.userId, { planId: plan.id, teamId: team.id, teamName: team.name, eventName: plan.event.name })
  revalidate()
  return syncError ? fail(syncError) : { ok: true }
}

const removeMemberSchema = z.object({ teamId: id, userId: id })

export async function removeTeamMember(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(removeMemberSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await teamAccess(g.viewer, d.teamId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role, team } = access
  if (!canEditTeam(role, g.viewer.userId, team.leadId)) return fail(NO_RIGHTS)
  if (d.userId === team.leadId) return fail('This is the team lead. Pick a new lead first.')
  if (!team.members.some((m) => m.userId === d.userId)) return { ok: true }
  const remaining = team.members.map((m) => m.userId).filter((x) => x !== d.userId)
  const ch = await teamChannelCheck(remaining, team.leadId, plan.safeguardingLeadId)
  if (ch) return fail(ch)

  await prisma.planTeamMember.deleteMany({ where: { teamId: team.id, userId: d.userId } })
  await audit(g.viewer.userId, 'PLAN_MEMBER_REMOVED', 'PlanTeam', team.id, { userId: d.userId })
  const syncError = await sync(plan.id)
  revalidate()
  return syncError ? fail(syncError) : { ok: true }
}

const minorDetailsSchema = z.object({
  teamId: id,
  userId: id,
  supervisorId: id.nullable().optional(),
  consentOnFile: z.boolean().optional(),
  dayRole: shortText(200).nullable().optional(),
})

export async function setMinorDayDetails(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(minorDetailsSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await teamAccess(g.viewer, d.teamId)
  if (!access) return fail(NOT_FOUND)
  const { role, team } = access
  // Supervisor, consent and role on the day: admin, event lead, safeguarding lead only (not the team lead).
  if (!canEditMinorDayDetails(role)) return fail(NO_RIGHTS)
  const member = team.members.find((m) => m.userId === d.userId)
  if (!member) return fail('They are not on this team.')

  const minors = await minorIdsAmong([d.userId, ...(d.supervisorId ? [d.supervisorId] : [])])
  const isMinor = minors.has(d.userId)
  if (isMinor && d.supervisorId === null) return fail(NEEDS_SUPERVISOR)
  if (d.supervisorId) {
    const inactive = await checkActive([d.supervisorId])
    if (inactive) return fail(inactive)
    if (minors.has(d.supervisorId)) return fail(SUPERVISOR_MUST_BE_ADULT)
  }
  const consentChanged = d.consentOnFile !== undefined && d.consentOnFile !== member.consentOnFile
  await prisma.planTeamMember.update({
    where: { id: member.id },
    data: {
      supervisorId: isMinor ? d.supervisorId : undefined,
      consentOnFile: isMinor ? d.consentOnFile : undefined,
      consentRecordedAt: isMinor && consentChanged ? (d.consentOnFile ? new Date() : null) : undefined,
      consentRecordedById: isMinor && consentChanged ? (d.consentOnFile ? g.viewer.userId : null) : undefined,
      dayRole: d.dayRole === undefined ? undefined : d.dayRole || null,
    },
  })
  await audit(g.viewer.userId, 'PLAN_MEMBER_DAY_DETAILS', 'PlanTeam', team.id, {
    userId: d.userId,
    fields: Object.keys(d).filter((k) => k !== 'teamId' && k !== 'userId'),
  })
  revalidate()
  return { ok: true }
}

// ============================================
// Status
// ============================================

const statusSchema = z.object({
  teamId: id,
  status: z.enum(['ON_TRACK', 'AT_RISK', 'BEHIND']),
  done: shortText(1000).nullable().optional(),
  next: shortText(1000).nullable().optional(),
  needsHelp: shortText(1000).nullable().optional(),
})

/**
 * Upserts this team's update for the next check-in (with the app's suggestion beside it) and sets the
 * team's current status. statusNote keeps the most useful line: needs help, else next, else done.
 */
export async function setTeamStatus(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(statusSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await teamAccess(g.viewer, d.teamId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role, team } = access
  if (!canEditTeam(role, g.viewer.userId, team.leadId)) return fail(NO_RIGHTS)

  const now = new Date()
  const zone = planZone(plan)
  const today = planToday(now, zone)
  const checkInOn = nextCheckIn(plan.checkInWeekday, plan.checkInTime, today, minutesNowIn(zone, now))
  const todayDate = keyToDate(today)
  const [overdueTasks, overdueMilestones] = await Promise.all([
    prisma.task.count({ where: { planTeamId: team.id, archivedAt: null, status: { not: 'COMPLETED' }, dueDate: { lt: todayDate } } }),
    prisma.projectMilestone.count({ where: { projectId: plan.projectId, planTeamId: team.id, completedAt: null, dueDate: { lt: todayDate } } }),
  ])
  const suggested = suggestStatus({ overdueTasks, overdueMilestones })
  const done = d.done || null
  const next = d.next || null
  const needsHelp = d.needsHelp || null

  await prisma.$transaction([
    prisma.planStatusUpdate.upsert({
      where: { teamId_checkInOn: { teamId: team.id, checkInOn } },
      create: { teamId: team.id, checkInOn, status: d.status, suggested, done, next, needsHelp, setById: g.viewer.userId },
      update: { status: d.status, suggested, done, next, needsHelp, setById: g.viewer.userId },
    }),
    prisma.planTeam.update({
      where: { id: team.id },
      data: { status: d.status, statusNote: needsHelp ?? next ?? done, statusSetAt: now, statusSetById: g.viewer.userId },
    }),
    prisma.auditLog.create({
      data: {
        userId: g.viewer.userId,
        action: 'PLAN_TEAM_STATUS',
        entityType: 'PlanTeam',
        entityId: team.id,
        details: JSON.stringify({ status: d.status, suggested, checkInOn }),
      },
    }),
  ])
  revalidate()
  return { ok: true }
}

// ============================================
// Tasks
// ============================================

const addTaskSchema = z.object({
  teamId: id,
  title: z.string().trim().min(1, 'Give the task a title').max(200, 'Keep the title under 200 characters'),
  assigneeId: id,
  dueOffsetDays: offset,
  description: shortText(5000).optional(),
})

export async function addPlanTask(input: unknown): Promise<ActionResult<{ taskId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(addTaskSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await teamAccess(g.viewer, d.teamId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role, team } = access
  if (!canEditTeam(role, g.viewer.userId, team.leadId)) return fail(NO_RIGHTS)
  if (!team.members.some((m) => m.userId === d.assigneeId) && team.leadId !== d.assigneeId) {
    return fail('Add them to the team first, then give them the task.')
  }
  const inactive = await checkActive([d.assigneeId])
  if (inactive) return fail(inactive)

  const dueDate = keyToDate(dueFromOffset(eventDayKey(plan.event.startDate), d.dueOffsetDays))
  const task = await prisma.$transaction(async (tx) => {
    const t = await tx.task.create({
      data: {
        title: d.title,
        description: d.description || null,
        projectId: plan.projectId,
        planTeamId: team.id,
        assigneeId: d.assigneeId,
        createdById: g.viewer.userId,
        assignedById: g.viewer.userId,
        dueOffsetDays: d.dueOffsetDays,
        dueDate,
      },
      select: { id: true, title: true, dueDate: true },
    })
    await tx.auditLog.create({
      data: { userId: g.viewer.userId, action: 'TASK_CREATED', entityType: 'Task', entityId: t.id, details: JSON.stringify({ title: d.title, planId: plan.id }) },
    })
    return t
  })
  await notifyPlanTaskAssigned(g.viewer.userId, d.assigneeId, task)
  revalidate()
  return { ok: true, data: { taskId: task.id } }
}

/** A plan task with its plan access, or null. */
async function planTaskAccess(viewer: PlanViewer, taskId: string) {
  const task = await prisma.task.findUnique({ where: { id: taskId } })
  if (!task || task.archivedAt || !task.projectId) return null
  const plan = await prisma.eventPlan.findUnique({ where: { projectId: task.projectId }, select: { id: true } })
  if (!plan) return null
  const access = await planAccess(viewer, plan.id)
  if (!access) return null
  return { ...access, task }
}

function teamLeadOf(plan: PlanAccess['plan'], teamId: string | null): string | null {
  return teamId ? plan.teams.find((t) => t.id === teamId)?.leadId ?? null : null
}

function mayManageTaskIn(role: PlanViewerRole, viewerId: string, plan: PlanAccess['plan'], teamId: string | null): boolean {
  const lead = teamLeadOf(plan, teamId)
  return lead ? canEditTeam(role, viewerId, lead) : canEditPlan(role)
}

const planStatusSchema = z.object({ taskId: id, group: z.enum(['TODO', 'DOING', 'DONE']) })

/**
 * To do / Doing / Done for a plan task. Unlike setTaskStatus (tasks.ts) it does not need the
 * PROJECT_MANAGEMENT feature: being on the plan is enough. Who may: the task's owner (under-18s
 * included, own tasks only), or admin / event lead / that team's lead. Not while viewing as someone.
 */
export async function setPlanTaskStatus(input: unknown): Promise<ActionResult> {
  { const paused = await refuseIfPaused(); if (paused) return fail(paused) } // Pause (Release 3)
  if (!(await eventPlanningOn())) return fail('Event plans are turned off.')
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  if (viewer.isImpersonating) return fail('Not available while viewing as another user')
  const p = parse(planStatusSchema, input)
  if (!p.ok) return p
  const access = await planTaskAccess(viewer, p.data.taskId)
  if (!access) return fail('That task is not available. Reload the page and try again.')
  const { plan, role, task } = access
  const isOwner = task.assigneeId === viewer.userId
  if (!isOwner && (role === 'MINOR' || !mayManageTaskIn(role, viewer.userId, plan, task.planTeamId))) return fail(NO_RIGHTS)

  const change = statusChange(task.status, p.data.group as TaskGroup, new Date())
  if (!change) return { ok: true }
  // Done also releases every task waiting on this one, in the same transaction.
  const released = await prisma.$transaction(async (tx) => {
    const { count } = await tx.task.updateMany({ where: { id: task.id, status: task.status }, data: change })
    if (!count) return null
    await tx.auditLog.create({
      data: { userId: viewer.userId, action: 'TASK_STATUS', entityType: 'Task', entityId: task.id, details: JSON.stringify({ from: task.status, to: change.status }) },
    })
    return change.status === 'COMPLETED' ? await releaseWaitingOn(tx, [task.id], viewer.userId) : []
  })
  if (!released) return fail('This task was changed somewhere else. Reload the page and try again.')
  if (released.length) {
    try {
      await notifyBlockerDone(released, viewer.userId)
    } catch (error) {
      console.error('Blocker-done notice failed:', error)
    }
  }
  revalidate()
  revalidatePath('/coach/tasks')
  revalidatePath('/ambassador/tasks')
  revalidatePath('/admin/my-tasks')
  return { ok: true }
}

const updateTaskSchema = z.object({
  taskId: id,
  title: z.string().trim().min(1, 'Give the task a title').max(200, 'Keep the title under 200 characters').optional(),
  assigneeId: id.optional(),
  dueOffsetDays: offset.optional(),
  teamId: id.optional(),
})

export async function updatePlanTask(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(updateTaskSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await planTaskAccess(g.viewer, d.taskId)
  if (!access) return fail('That task is not available. Reload the page and try again.')
  const { plan, role, task } = access
  if (!mayManageTaskIn(role, g.viewer.userId, plan, task.planTeamId)) return fail(NO_RIGHTS)

  const newTeamId = d.teamId !== undefined && d.teamId !== task.planTeamId ? d.teamId : null
  if (newTeamId) {
    const target = plan.teams.find((t) => t.id === newTeamId)
    if (!target) return fail('Pick a team on this plan.')
    if (!canEditTeam(role, g.viewer.userId, target.leadId)) return fail('You can move tasks only into a team you lead.')
  }
  const teamId = newTeamId ?? task.planTeamId
  const team = teamId ? plan.teams.find((t) => t.id === teamId) : undefined
  const assigneeId = d.assigneeId ?? task.assigneeId
  const assigneeChanged = assigneeId !== task.assigneeId
  if (assigneeId && (assigneeChanged || newTeamId) && team && !team.members.some((m) => m.userId === assigneeId) && team.leadId !== assigneeId) {
    return fail('Add them to the team first, then give them the task.')
  }
  if (assigneeChanged && assigneeId) {
    const inactive = await checkActive([assigneeId])
    if (inactive) return fail(inactive)
  }
  const offsetChanged = d.dueOffsetDays !== undefined && d.dueOffsetDays !== task.dueOffsetDays
  const dueDate = offsetChanged ? keyToDate(dueFromOffset(eventDayKey(plan.event.startDate), d.dueOffsetDays as number)) : undefined
  const titleChanged = d.title !== undefined && d.title !== task.title
  if (!titleChanged && !assigneeChanged && !offsetChanged && !newTeamId) return { ok: true }
  if ((assigneeChanged || newTeamId) && (await minorBlockerError(plan, assigneeId, teamId, task.waitingOnTaskId, task.waitingOnUserId))) {
    return fail(MINOR_BLOCKER_MOVE)
  }

  const updated = await prisma.$transaction(async (tx) => {
    const t = await tx.task.update({
      where: { id: task.id },
      data: {
        title: titleChanged ? d.title : undefined,
        assigneeId: assigneeChanged ? assigneeId : undefined,
        assignedById: assigneeChanged ? g.viewer.userId : undefined,
        dueOffsetDays: offsetChanged ? d.dueOffsetDays : undefined,
        dueDate,
        planTeamId: newTeamId ?? undefined,
      },
      select: { id: true, title: true, dueDate: true },
    })
    if (titleChanged || newTeamId) {
      await tx.auditLog.create({
        data: { userId: g.viewer.userId, action: 'TASK_UPDATED', entityType: 'Task', entityId: task.id, details: JSON.stringify({ fields: [titleChanged && 'title', newTeamId && 'team'].filter(Boolean) }) },
      })
    }
    if (offsetChanged) {
      await tx.auditLog.create({
        data: {
          userId: g.viewer.userId,
          action: 'TASK_DUE',
          entityType: 'Task',
          entityId: task.id,
          details: JSON.stringify({ from: task.dueDate?.toISOString().slice(0, 10) ?? null, to: dueDate?.toISOString().slice(0, 10) ?? null }),
        },
      })
    }
    if (assigneeChanged) {
      await tx.auditLog.create({
        data: { userId: g.viewer.userId, action: 'TASK_REASSIGNED', entityType: 'Task', entityId: task.id, details: JSON.stringify({ from: task.assigneeId, to: assigneeId }) },
      })
    }
    return t
  })
  if (assigneeChanged && assigneeId) await notifyPlanTaskAssigned(g.viewer.userId, assigneeId, updated)
  revalidate()
  return { ok: true }
}

const blockerSchema = z.object({
  taskId: id,
  waitingOnTaskId: id.nullable().optional(),
  waitingOnUserId: id.nullable().optional(),
  note: shortText(300).nullable().optional(),
})

/** Sets or clears what a task waits on (all null = clear). The task's owner may do this on their own task. */
export async function setTaskBlocker(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(blockerSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await planTaskAccess(g.viewer, d.taskId)
  if (!access) return fail('That task is not available. Reload the page and try again.')
  const { plan, role, task } = access
  if (task.assigneeId !== g.viewer.userId && !mayManageTaskIn(role, g.viewer.userId, plan, task.planTeamId)) return fail(NO_RIGHTS)

  const waitingOnTaskId = d.waitingOnTaskId ?? null
  const waitingOnUserId = d.waitingOnUserId ?? null
  const note = d.note?.trim() || null
  const clear = !waitingOnTaskId && !waitingOnUserId && !note

  let defaultNote: string | null = null
  if (waitingOnTaskId) {
    if (waitingOnTaskId === task.id) return fail('A task can’t wait on itself.')
    const blocker = await prisma.task.findFirst({ where: { id: waitingOnTaskId, projectId: plan.projectId, archivedAt: null }, select: { title: true, status: true } })
    if (!blocker) return fail('Pick a task from this plan.')
    if (blocker.status === 'COMPLETED') return fail('That task is already done, so there is nothing to wait for.')
    defaultNote = blocker.title
  }
  if (waitingOnUserId) {
    if (!planPeople(plan).has(waitingOnUserId)) return fail('Pick someone on this plan.')
    if (!defaultNote) defaultNote = displayName((await loadPeople([waitingOnUserId])).get(waitingOnUserId))
  }
  // Safeguarding: an under-18's task waits only on its own team's tasks and people.
  const minorError = clear ? null : await minorBlockerError(plan, task.assigneeId, task.planTeamId, waitingOnTaskId, waitingOnUserId)
  if (minorError) return fail(minorError)

  await prisma.$transaction([
    prisma.task.update({
      where: { id: task.id },
      data: clear
        ? { waitingOn: null, waitingSince: null, waitingOnTaskId: null, waitingOnUserId: null }
        : { waitingOn: note ?? defaultNote, waitingSince: task.waitingSince ?? new Date(), waitingOnTaskId, waitingOnUserId },
    }),
    prisma.auditLog.create({
      data: {
        userId: g.viewer.userId,
        action: 'TASK_WAITING',
        entityType: 'Task',
        entityId: task.id,
        details: JSON.stringify({ waiting: !clear, note: clear ? null : note ?? defaultNote, waitingOnTaskId, waitingOnUserId }),
      },
    }),
  ])
  revalidate()
  return { ok: true }
}

// ============================================
// Milestones
// ============================================

const addMilestoneSchema = z.object({
  planId: id,
  name: z.string().trim().min(1, 'Give the milestone a name').max(120, 'Keep the name under 120 characters'),
  dueOffsetDays: offset,
  teamId: id.nullable().optional(),
})

export async function addMilestone(input: unknown): Promise<ActionResult<{ milestoneId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(addMilestoneSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await planAccess(g.viewer, d.planId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role } = access
  const teamId = d.teamId ?? null
  if (teamId && !plan.teams.some((t) => t.id === teamId)) return fail('Pick a team on this plan.')
  if (!mayManageTaskIn(role, g.viewer.userId, plan, teamId)) return fail(NO_RIGHTS)

  const m = await prisma.projectMilestone.create({
    data: {
      projectId: plan.projectId,
      name: d.name,
      dueOffsetDays: d.dueOffsetDays,
      dueDate: keyToDate(dueFromOffset(eventDayKey(plan.event.startDate), d.dueOffsetDays)),
      planTeamId: teamId,
    },
    select: { id: true },
  })
  await audit(g.viewer.userId, 'PLAN_MILESTONE_ADDED', 'ProjectMilestone', m.id, { planId: plan.id, name: d.name })
  revalidate()
  return { ok: true, data: { milestoneId: m.id } }
}

async function milestoneAccess(viewer: PlanViewer, milestoneId: string) {
  const m = await prisma.projectMilestone.findUnique({ where: { id: milestoneId } })
  if (!m) return null
  const plan = await prisma.eventPlan.findUnique({ where: { projectId: m.projectId }, select: { id: true } })
  if (!plan) return null
  const access = await planAccess(viewer, plan.id)
  if (!access) return null
  return { ...access, milestone: m }
}

const updateMilestoneSchema = z.object({
  milestoneId: id,
  name: z.string().trim().min(1, 'Give the milestone a name').max(120, 'Keep the name under 120 characters').optional(),
  dueOffsetDays: offset.optional(),
  teamId: id.nullable().optional(),
})

export async function updateMilestone(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(updateMilestoneSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await milestoneAccess(g.viewer, d.milestoneId)
  if (!access) return fail('That milestone is not available. Reload the page and try again.')
  const { plan, role, milestone } = access
  if (!mayManageTaskIn(role, g.viewer.userId, plan, milestone.planTeamId)) return fail(NO_RIGHTS)
  if (d.teamId !== undefined && d.teamId !== milestone.planTeamId) {
    if (d.teamId && !plan.teams.some((t) => t.id === d.teamId)) return fail('Pick a team on this plan.')
    if (!mayManageTaskIn(role, g.viewer.userId, plan, d.teamId)) return fail(NO_RIGHTS)
  }
  if (milestone.fixedKind && d.dueOffsetDays !== undefined && d.dueOffsetDays !== milestone.dueOffsetDays) {
    return fail('This milestone is fixed to the event day, so its date moves with the event.')
  }
  const offsetChanged = d.dueOffsetDays !== undefined && d.dueOffsetDays !== milestone.dueOffsetDays
  await prisma.projectMilestone.update({
    where: { id: milestone.id },
    data: {
      name: d.name,
      dueOffsetDays: offsetChanged ? d.dueOffsetDays : undefined,
      dueDate: offsetChanged ? keyToDate(dueFromOffset(eventDayKey(plan.event.startDate), d.dueOffsetDays as number)) : undefined,
      planTeamId: d.teamId === undefined ? undefined : d.teamId,
    },
  })
  await audit(g.viewer.userId, 'PLAN_MILESTONE_UPDATED', 'ProjectMilestone', milestone.id, { fields: Object.keys(d).filter((k) => k !== 'milestoneId') })
  revalidate()
  return { ok: true }
}

const completeMilestoneSchema = z.object({ milestoneId: id, done: z.boolean() })

export async function completeMilestone(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(completeMilestoneSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await milestoneAccess(g.viewer, d.milestoneId)
  if (!access) return fail('That milestone is not available. Reload the page and try again.')
  const { plan, role, milestone } = access
  if (!mayManageTaskIn(role, g.viewer.userId, plan, milestone.planTeamId)) return fail(NO_RIGHTS)
  if ((milestone.completedAt !== null) === d.done) return { ok: true }
  await prisma.projectMilestone.update({ where: { id: milestone.id }, data: { completedAt: d.done ? new Date() : null } })
  await audit(g.viewer.userId, 'PLAN_MILESTONE_DONE', 'ProjectMilestone', milestone.id, { done: d.done })
  revalidate()
  return { ok: true }
}

// ============================================
// Decisions and check-in
// ============================================

const decisionSchema = z.object({
  planId: id,
  teamId: id.nullable().optional(),
  decision: z.string().trim().min(1, 'Write the decision').max(1000, 'Keep the decision under 1,000 characters'),
  decidedById: id,
  decidedOn: dayKey,
})

/** Plan decisions: admin or event lead. Team decisions: also that team's lead. */
export async function logDecision(input: unknown): Promise<ActionResult<{ decisionId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(decisionSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await planAccess(g.viewer, d.planId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role } = access
  const teamId = d.teamId ?? null
  if (teamId && !plan.teams.some((t) => t.id === teamId)) return fail('Pick a team on this plan.')
  if (!mayManageTaskIn(role, g.viewer.userId, plan, teamId)) return fail(NO_RIGHTS)
  if (!planPeople(plan).has(d.decidedById)) return fail('Pick someone on this plan.')

  const row = await prisma.planDecision.create({
    data: { planId: plan.id, teamId, decision: d.decision, decidedById: d.decidedById, decidedOn: d.decidedOn, createdById: g.viewer.userId },
    select: { id: true },
  })
  await audit(g.viewer.userId, 'PLAN_DECISION', 'PlanDecision', row.id, { planId: plan.id, teamId })
  revalidate()
  return { ok: true, data: { decisionId: row.id } }
}

const notesSchema = z.object({
  planId: id,
  heldOn: dayKey,
  notes: z.string().trim().max(10000, 'Keep the notes under 10,000 characters'),
  post: z.boolean(),
})

/**
 * Saves the check-in notes; with post, puts them in the plan channel (adults only) with every decision logged
 * since the previous check-in's post.
 */
export async function saveCheckInNotes(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(notesSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await planAccess(g.viewer, d.planId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role } = access
  if (!canEditPlan(role)) return fail(NO_RIGHTS)

  const checkIn = await prisma.planCheckIn.upsert({
    where: { planId_heldOn: { planId: plan.id, heldOn: d.heldOn } },
    create: { planId: plan.id, heldOn: d.heldOn, notes: d.notes || null, createdById: g.viewer.userId },
    update: { notes: d.notes || null },
    select: { id: true },
  })
  await audit(g.viewer.userId, 'PLAN_CHECK_IN_NOTES', 'EventPlan', plan.id, { heldOn: d.heldOn, post: d.post })

  if (d.post) {
    let channelId = plan.channelId
    if (!channelId) {
      await sync(plan.id)
      channelId = (await prisma.eventPlan.findUnique({ where: { id: plan.id }, select: { channelId: true } }))?.channelId ?? null
    }
    if (!channelId) {
      revalidate()
      return fail('Notes saved, but the plan channel is not ready yet, so they were not posted. Try again in a moment.')
    }
    // Every decision logged since the previous check-in's post (any date), so none is skipped.
    const previous = await prisma.planCheckIn.findFirst({
      where: { planId: plan.id, heldOn: { lt: d.heldOn }, postedAt: { not: null } },
      orderBy: { heldOn: 'desc' },
      select: { postedAt: true },
    })
    const previousPostedAt = previous?.postedAt ?? null
    const decisions = decisionsForPost(
      await prisma.planDecision.findMany({
        where: { planId: plan.id, ...(previousPostedAt ? { createdAt: { gt: previousPostedAt } } : {}) },
        orderBy: { createdAt: 'asc' },
        select: { decision: true, teamId: true, createdAt: true },
      }),
      previousPostedAt
    )
    const teamName = new Map(plan.teams.map((t) => [t.id, t.name]))
    const lines = [`Check-in notes, ${formatDueDay(d.heldOn)}`, '', d.notes || 'No notes.']
    if (decisions.length) {
      lines.push('', 'Decisions:')
      for (const x of decisions) lines.push(`- ${x.decision}${x.teamId && teamName.get(x.teamId) ? ` (${teamName.get(x.teamId)})` : ''}`)
    }
    const post = await prisma.channelPost.create({ data: { channelId, authorId: g.viewer.userId, content: lines.join('\n') }, select: { id: true } })
    await prisma.planCheckIn.update({ where: { id: checkIn.id }, data: { channelPostId: post.id, postedAt: new Date() } })
  }
  revalidate()
  return { ok: true }
}

// ============================================
// Event date
// ============================================

const dateSchema = z.object({ planId: id, eventDay: dayKey })

/** Moves the event (keeping its time of day) and every open plan task, milestone and run-of-show row with it. */
export async function changeEventDate(input: unknown): Promise<ActionResult<{ moved: number; runOfShow: number }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(dateSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await planAccess(g.viewer, d.planId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role } = access
  if (!canEditPlan(role)) return fail(NO_RIGHTS)
  if (Number.isNaN(keyToDate(d.eventDay).getTime())) return fail('Pick a date')

  const event = await prisma.event.findUnique({ where: { id: plan.eventId }, select: { id: true, startDate: true, endDate: true } })
  if (!event) return fail(NOT_FOUND)
  const oldDay = eventDayKey(event.startDate)
  if (oldDay !== d.eventDay) {
    const newStart = startDateOnDay(event.startDate, d.eventDay)
    const shift = newStart.getTime() - event.startDate.getTime()
    await prisma.event.update({
      where: { id: event.id },
      data: { startDate: newStart, endDate: event.endDate ? new Date(event.endDate.getTime() + shift) : undefined },
    })
    await audit(g.viewer.userId, 'PLAN_EVENT_DATE', 'EventPlan', plan.id, { from: oldDay, to: d.eventDay })
  }
  // Also re-runs when the day is unchanged, so items left behind by an earlier failure catch up. The old day lets
  // the run of show move by the same number of days (F16; it has no offsets, so it moves only on a real change).
  const { moved, runOfShow } = await movePlanDates(plan.id, d.eventDay, g.viewer.userId, { fromEventDay: oldDay })
  revalidate()
  revalidatePath('/admin/events')
  revalidatePath('/coach/events')
  return { ok: true, data: { moved, runOfShow } }
}

// ============================================
// Comments on plan tasks (the handoff threads)
// ============================================
// Ordinary TaskComment rows, so the My tasks panel shows the same thread. Who may read and post:
// canCommentOnPlanTask (src/lib/event-plans/comments.ts, tested). Names only, never an email.

const commentTaskSchema = z.object({ taskId: id })
const planCommentSchema = z.object({
  taskId: id,
  body: z.string().trim().min(1, 'Write a comment first').max(2000, 'Keep the comment under 2,000 characters'),
})
const TASK_GONE = 'That task is not available. Reload the page and try again.'

/** The plan access for a task plus whether this viewer may read/post its comments. */
async function commentAccess(viewer: PlanViewer, taskId: string) {
  const access = await planTaskAccess(viewer, taskId)
  if (!access) return null
  const { plan, task } = access
  const role: PlanViewerRole = viewer.isMinor ? 'MINOR' : access.role
  const team = task.planTeamId ? plan.teams.find((t) => t.id === task.planTeamId) ?? null : null
  const isSetter = task.createdById === viewer.userId || task.assignedById === viewer.userId
  const [setterLinked, ownerMinor] = await Promise.all([
    isSetter && role !== 'MINOR' ? linkedFor(task).then((s) => s.has(viewer.userId)) : Promise.resolve(false),
    task.assigneeId ? minorIdsAmong([task.assigneeId]).then((s) => s.has(task.assigneeId as string)) : Promise.resolve(false),
  ])
  const allowed = canCommentOnPlanTask({
    role,
    viewerId: viewer.userId,
    task: { assigneeId: task.assigneeId, createdById: task.createdById, assignedById: task.assignedById },
    teamLeadId: team?.leadId ?? null,
    safeguardingLeadId: plan.safeguardingLeadId,
    ownerIsMinor: ownerMinor,
    setterLinked,
  })
  return allowed ? { ...access, role, team } : null
}

/** The comments on one plan task. Reading is allowed while viewing as someone; posting is not. */
export async function getPlanTaskComments(input: unknown): Promise<ActionResult<{ comments: PlanTaskCommentDTO[]; canPost: boolean }>> {
  if (!(await eventPlanningOn())) return fail('Event plans are turned off.')
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  const p = parse(commentTaskSchema, input)
  if (!p.ok) return p
  const access = await commentAccess(viewer, p.data.taskId)
  if (!access) return fail(TASK_GONE)
  const rows = await prisma.taskComment.findMany({
    where: { taskId: access.task.id },
    orderBy: { createdAt: 'asc' },
    take: 200,
    select: { id: true, authorId: true, body: true, createdAt: true },
  })
  const people = await loadPeople(rows.map((r) => r.authorId))
  return {
    ok: true,
    data: {
      comments: rows.map((r) => ({
        id: r.id,
        authorName: r.authorId === viewer.userId ? 'You' : displayName(people.get(r.authorId)),
        mine: r.authorId === viewer.userId,
        // Safeguarding: an under-18 never gets a phone number or email in a comment.
        body: access.role === 'MINOR' || viewer.isMinor ? stripContactText(r.body) : r.body,
        createdAt: r.createdAt.toISOString(),
      })),
      canPost: !viewer.isImpersonating,
    },
  }
}

/** The plan page a recipient opens from the notice (an under-18 lands on their own plan page). */
function commentNoticePath(role: string, isMinor: boolean, planId: string, teamId: string | null, taskId: string): string {
  const base = role === 'ADMIN' ? '/admin' : role === 'COACH' ? '/coach' : '/ambassador'
  if (isMinor) return `/ambassador/plans/${planId}`
  const q = new URLSearchParams()
  if (teamId) q.set('team', teamId)
  q.set('task', taskId)
  return `${base}/plans/${planId}/teams?${q.toString()}`
}

/**
 * Posts a comment on a plan task. Notices (in-app + push, never email) go to the owner, the linked
 * setters and the team lead, never the author; an under-18 author reaches only adults on their team's
 * channel list (planCommentRecipients).
 */
export async function addPlanTaskComment(input: unknown): Promise<ActionResult> {
  { const paused = await refuseIfPaused(); if (paused) return fail(paused) } // Pause (Release 3)
  if (!(await eventPlanningOn())) return fail('Event plans are turned off.')
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  if (viewer.isImpersonating) return fail('Not available while viewing as another user')
  const p = parse(planCommentSchema, input)
  if (!p.ok) return p
  const access = await commentAccess(viewer, p.data.taskId)
  if (!access) return fail(TASK_GONE)
  const { plan, task, team, role } = access
  const body = p.data.body

  await prisma.$transaction([
    prisma.taskComment.create({ data: { taskId: task.id, authorId: viewer.userId, body } }),
    prisma.auditLog.create({
      data: { userId: viewer.userId, action: 'TASK_COMMENT', entityType: 'Task', entityId: task.id, details: JSON.stringify({ length: body.length, planId: plan.id }) },
    }),
  ])

  try {
    const teamChannelIds = team ? Array.from(new Set([...team.members.map((m) => m.userId), team.leadId, ...(plan.safeguardingLeadId ? [plan.safeguardingLeadId] : [])])) : []
    const involved = [task.assigneeId, task.createdById, task.assignedById, team?.leadId, viewer.userId, ...teamChannelIds].filter((x): x is string => Boolean(x))
    const [linked, minorIds] = await Promise.all([linkedFor(task), minorIdsAmong(Array.from(new Set(involved)))])
    const recipients = planCommentRecipients({
      authorId: viewer.userId,
      authorIsMinor: role === 'MINOR' || viewer.isMinor,
      task: { assigneeId: task.assigneeId, createdById: task.createdById, assignedById: task.assignedById },
      teamLeadId: team?.leadId ?? null,
      linked,
      minorIds,
      teamChannelIds,
    })
    if (recipients.length) {
      const people = await loadPeople([viewer.userId, ...recipients])
      const from = fromLabel(people.get(viewer.userId))
      const recipientMinors = await minorIdsAmong(recipients)
      for (const uid of recipients) {
        const person = people.get(uid)
        if (!person) continue
        // Safeguarding: strip contacts for an under-18 BEFORE cutting to 140 (createTaskNotice strips again).
        const text = recipientMinors.has(uid) ? stripContactText(body) : body
        await createTaskNotice(
          `task-comment-${task.id}`,
          {
            userId: uid,
            title: `${from} commented on "${task.title.slice(0, 80)}"`,
            message: text.length > 140 ? `${text.slice(0, 137)}...` : text,
            entityType: 'Task',
            entityId: task.id,
            actionUrl: commentNoticePath(person.role, minorIds.has(uid), plan.id, task.planTeamId, task.id),
          },
          recipientMinors
        )
      }
    }
  } catch (error) {
    console.error('Plan task comment notice failed:', error)
  }
  revalidate()
  revalidatePath('/coach/tasks')
  revalidatePath('/ambassador/tasks')
  revalidatePath('/admin/my-tasks')
  return { ok: true }
}

// ============================================
// Suggested tasks from the template
// ============================================

const fromTemplateSchema = z.object({
  teamId: id,
  titles: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
  startPastFromToday: z.boolean().optional(),
})

/**
 * Adds the chosen template tasks (all suggestions when `titles` is left out) to a team, with relative dates
 * from the event day, owned by the team lead. Titles the team already has are skipped.
 * A suggestion whose real date (event day + offset) is before today in the plan's zone is "past":
 * with `startPastFromToday` it is created due today (the server's today, in the plan's zone); without it,
 * it keeps its real date. The dialog leaves past ones unticked, so a past title arriving here without the
 * flag was ticked on purpose (e.g. an admin recording work that was due earlier), and is honoured.
 */
export async function addTasksFromTemplate(input: unknown): Promise<ActionResult<{ added: number }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(fromTemplateSchema, input)
  if (!p.ok) return p
  const d = p.data
  const access = await teamAccess(g.viewer, d.teamId)
  if (!access) return fail(NOT_FOUND)
  const { plan, role, team } = access
  if (!canEditTeam(role, g.viewer.userId, team.leadId)) return fail(NO_RIGHTS)

  const existing = await prisma.task.findMany({ where: { planTeamId: team.id, archivedAt: null }, select: { title: true } })
  let picks = suggestedTasksFor(plan.kind as PlanKindValue, team.name, existing.map((t) => t.title))
  if (d.titles) {
    const wanted = new Set(d.titles)
    picks = picks.filter((t) => wanted.has(t.title))
  }
  if (!picks.length) return d.titles?.length ? fail('Those tasks are already on this team.') : fail('There are no suggested tasks for this team.')

  const eventDay = eventDayKey(plan.event.startDate)
  const dated = datedTemplatePicks(picks, eventDay, planToday(new Date(), planZone(plan)), d.startPastFromToday === true)
  const created = await prisma.$transaction(async (tx) => {
    const rows = []
    for (const t of dated) {
      rows.push(
        await tx.task.create({
          data: {
            title: t.title,
            projectId: plan.projectId,
            planTeamId: team.id,
            assigneeId: team.leadId,
            createdById: g.viewer.userId,
            assignedById: g.viewer.userId,
            dueOffsetDays: t.offset,
            dueDate: keyToDate(t.dueKey),
          },
          select: { id: true, title: true, dueDate: true },
        })
      )
    }
    await tx.auditLog.create({
      data: {
        userId: g.viewer.userId,
        action: 'PLAN_TEMPLATE_TASKS',
        entityType: 'PlanTeam',
        entityId: team.id,
        details: JSON.stringify({
          planId: plan.id,
          count: rows.length,
          taskIds: rows.map((r) => r.id),
          startedFromToday: dated.filter((t) => t.past && d.startPastFromToday).length,
        }),
      },
    })
    return rows
  })
  if (team.leadId !== g.viewer.userId) {
    try {
      await notifyAssigned(g.viewer.userId, team.leadId, created)
    } catch (error) {
      console.error('Template tasks notice failed:', error)
    }
  }
  revalidate()
  return { ok: true, data: { added: created.length } }
}
