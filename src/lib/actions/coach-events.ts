'use server'

// Event plans P3-14: coaches create and run events (docs/conference-planning/SPEC.md P3-14).
// Coach writes (create / edit / delete their own event) and the admin oversight actions (approve a coach's
// sign-up page, step in as event lead, approve a safeguarding lead). Event writes for admins stay in events.ts.
// Each action: Zod, the viewer from the session, the flag, not viewing as someone else, re-reads the row from the
// database (nothing from the browser is trusted), an audit row, revalidatePath.

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { createTaskNotice, loadPeople } from '@/lib/tasks/server'
import { canCreateEvents } from '@/lib/event-plans/coach-events'
import { coachEventsOn } from '@/lib/event-plans/coach-events-server'
import { minorIdsAmong } from '@/lib/event-plans/safeguarding-server'
import { eventDayKey, eventPlanningOn, movePlanForEvent, planToday, planViewerFromSession } from '@/lib/event-plans/server'
import { planPathFor } from '@/lib/event-plans/notify'
import { eventInputToStored, eventZone } from '@/lib/event-plans/dates'
import { updatePlan } from '@/lib/actions/event-plans'
import type { ActionResult, PlanViewer } from '@/lib/event-plans/types'

// ============================================
// Shared (copied from event-plans.ts)
// ============================================

const id = z.string().min(1).max(64)
const NOT_FOUND = 'That event is not available. Reload the page and try again.'
const PLAN_NOT_FOUND = 'That plan is not available. Reload the page and try again.'
const VIEW_AS = 'Not available while viewing as another user'
const EVENT_HAS_PLAN_ERROR = "This event has a plan, so it can't be deleted. Ask an admin to archive the plan instead."
const EVENT_HAS_ARCHIVED_PLAN_ERROR = "Its plan is archived. Plans are kept for the record, so the event can't be deleted."

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): { ok: true; data: z.infer<T> } | { ok: false; error: string } {
  const r = schema.safeParse(input)
  if (!r.success) return fail(r.error.issues[0]?.message ?? 'Invalid input')
  return { ok: true, data: r.data }
}

async function audit(userId: string, action: string, entityType: string, entityId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { userId, action, entityType, entityId, details: JSON.stringify(details) } })
}

function revalidateEventLists() {
  revalidatePath('/coach/events')
  revalidatePath('/coach')
  revalidatePath('/admin/events')
  revalidatePath('/admin/plans/coach-events')
}

function revalidatePlans() {
  revalidatePath('/admin/plans', 'layout')
  revalidatePath('/coach/plans', 'layout')
  revalidatePath('/ambassador/plans', 'layout')
}

type CoachGate = { ok: true; viewer: PlanViewer } | { ok: false; error: string }

/** A coach, in the coach view, not viewing as someone, an adult, with "Available to Coaches" on. */
async function coachGate(): Promise<CoachGate> {
  { const paused = await refuseIfPaused(); if (paused) return fail(paused) } // Pause (Release 3)
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  if (viewer.isImpersonating) return fail(VIEW_AS)
  const on = await coachEventsOn()
  if (!canCreateEvents({ isAdmin: false, isCoach: viewer.roleView === 'COACH', coachEventsOn: on }) || viewer.isMinor) {
    return fail('Only coaches can create events here.')
  }
  return { ok: true, viewer }
}

/** An admin, in the admin view, not viewing as someone else. Plan actions also need event planning on. */
async function adminGate(needsPlanning: boolean): Promise<CoachGate> {
  if (needsPlanning && !(await eventPlanningOn())) return fail('Event plans are turned off.')
  const viewer = await planViewerFromSession()
  if (!viewer) return fail('Unauthorized')
  if (viewer.isImpersonating) return fail(VIEW_AS)
  if (!viewer.isAdmin || viewer.roleView !== 'ADMIN') return fail('Only admins can do this.')
  return { ok: true, viewer }
}

// ============================================
// Coach: their own events
// ============================================

const LOCAL_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

/**
 * A datetime-local value as stored: the wall clock in the event's zone, held in the UTC fields (eventInputToStored
 * in dates.ts; the same convention as the admin events form and eventDayKey). The schema has already checked
 * the shape; an impossible day (31 Feb) is caught by the caller.
 */
function asStored(value: string): Date {
  return eventInputToStored(value) ?? new Date(NaN)
}

const BAD_DAY = 'Pick a real date and time'

const eventFields = z
  .object({
    name: z.string().trim().min(1, 'Give the event a name').max(120, 'Keep the name under 120 characters'),
    description: z.string().trim().max(2000, 'Keep the description under 2000 characters').nullable(),
    location: z.string().trim().max(200, 'Keep the place under 200 characters').nullable(),
    startDate: z.string().regex(LOCAL_DT, 'Pick a start date and time'),
    endDate: z.union([z.string().regex(LOCAL_DT, 'Pick an end date and time'), z.literal(''), z.null()]),
    programId: z.union([id, z.literal(''), z.null()]),
  })
  .refine((d) => !d.endDate || d.endDate > d.startDate, { message: 'The end must be after the start', path: ['endDate'] })

const updateSchema = z.object({ eventId: id, event: eventFields })

/** The program must be one of the coach's own (CoachProgram.coachId = their coach profile). Error text or null. */
async function checkOwnProgram(coachUserId: string, programId: string | null): Promise<string | null> {
  if (!programId) return null
  const program = await prisma.coachProgram.findFirst({ where: { id: programId, coach: { userId: coachUserId } }, select: { id: true } })
  return program ? null : 'Pick one of your own programs.'
}

/** `zone`: the event's zone (its plan's, else the app default), so "today" is today where the event happens. */
function startNotPast(startDate: string, zone: string = eventZone(null)): string | null {
  if (!eventInputToStored(startDate)) return BAD_DAY
  return startDate.slice(0, 10) < planToday(new Date(), zone) ? 'Pick a day that is today or later.' : null
}

/** "New event" on /coach/events. The event belongs to the coach (createdById = coachUserId = them). */
export async function createCoachEvent(input: unknown): Promise<ActionResult<{ eventId: string }>> {
  const g = await coachGate()
  if (!g.ok) return g
  const p = parse(eventFields, input)
  if (!p.ok) return p
  const d = p.data
  const past = startNotPast(d.startDate)
  if (past) return fail(past)
  if (d.endDate && !eventInputToStored(d.endDate)) return fail(BAD_DAY)
  const programId = d.programId || null
  const programError = await checkOwnProgram(g.viewer.userId, programId)
  if (programError) return fail(programError)

  const event = await prisma.event.create({
    data: {
      name: d.name,
      description: d.description || null,
      location: d.location || null,
      startDate: asStored(d.startDate),
      endDate: d.endDate ? asStored(d.endDate) : null,
      isActive: true,
      requireOnboardingComplete: false,
      requiredApprovedAmbassadors: 0,
      createdById: g.viewer.userId,
      coachUserId: g.viewer.userId,
      programId,
    },
    select: { id: true },
  })
  await audit(g.viewer.userId, 'COACH_EVENT_CREATED', 'Event', event.id, { name: d.name, startDate: d.startDate, programId })
  revalidateEventLists()
  return { ok: true, data: { eventId: event.id } }
}

/** Edit the coach's own event. A new day moves the plan's dates (movePlanForEvent), as on the admin side. */
export async function updateCoachEvent(input: unknown): Promise<ActionResult> {
  const g = await coachGate()
  if (!g.ok) return g
  const p = parse(updateSchema, input)
  if (!p.ok) return p
  const { eventId, event: d } = p.data
  const before = await prisma.event.findUnique({
    where: { id: eventId },
    select: { id: true, coachUserId: true, startDate: true, plan: { select: { timeZone: true } } },
  })
  if (!before || before.coachUserId !== g.viewer.userId) return fail(NOT_FOUND)
  if (!eventInputToStored(d.startDate) || (d.endDate && !eventInputToStored(d.endDate))) return fail(BAD_DAY)
  const newStart = asStored(d.startDate)
  if (eventDayKey(newStart) !== eventDayKey(before.startDate)) {
    const past = startNotPast(d.startDate, eventZone(before.plan))
    if (past) return fail(past)
  }
  const programId = d.programId || null
  const programError = await checkOwnProgram(g.viewer.userId, programId)
  if (programError) return fail(programError)

  const claimed = await prisma.event.updateMany({
    where: { id: eventId, coachUserId: g.viewer.userId },
    data: {
      name: d.name,
      description: d.description || null,
      location: d.location || null,
      startDate: newStart,
      endDate: d.endDate ? asStored(d.endDate) : null,
      programId,
    },
  })
  if (claimed.count === 0) return fail(NOT_FOUND)
  await movePlanForEvent(eventId, before.startDate, newStart, g.viewer.userId)
  await audit(g.viewer.userId, 'COACH_EVENT_UPDATED', 'Event', eventId, {
    fields: Object.keys(d),
    startFrom: before.startDate.toISOString(),
    startTo: newStart.toISOString(),
  })
  revalidateEventLists()
  revalidatePlans()
  return { ok: true }
}

/** Delete the coach's own event, only while it has no plan (an archived plan counts: plans are kept). */
export async function deleteCoachEvent(eventId: unknown): Promise<ActionResult> {
  const g = await coachGate()
  if (!g.ok) return g
  const p = parse(id, eventId)
  if (!p.ok) return p
  const event = await prisma.event.findUnique({
    where: { id: p.data },
    select: { id: true, name: true, coachUserId: true, plan: { select: { id: true, archivedAt: true } } },
  })
  if (!event || event.coachUserId !== g.viewer.userId) return fail(NOT_FOUND)
  if (event.plan) return fail(event.plan.archivedAt ? EVENT_HAS_ARCHIVED_PLAN_ERROR : EVENT_HAS_PLAN_ERROR)
  try {
    // The plan check again inside the delete: a plan made a moment ago blocks it (EventPlan cascades from Event).
    const gone = await prisma.event.deleteMany({ where: { id: event.id, coachUserId: g.viewer.userId, plan: { is: null } } })
    if (gone.count === 0) return fail(EVENT_HAS_PLAN_ERROR)
  } catch (error) {
    console.error('Delete coach event failed:', error)
    return fail('The event could not be deleted. Try again.')
  }
  await audit(g.viewer.userId, 'COACH_EVENT_DELETED', 'Event', event.id, { name: event.name })
  revalidateEventLists()
  return { ok: true }
}

// ============================================
// Admin oversight
// ============================================

/** A coach event's plan, re-read for the admin actions. */
async function coachPlan(planId: string) {
  return prisma.eventPlan.findUnique({
    where: { id: planId },
    select: { id: true, archivedAt: true, signupApprovedAt: true, eventLeadId: true, event: { select: { name: true, coachUserId: true } } },
  })
}

/** The coach hears once that their page is approved (a copy of the notify.ts pattern; never fails the change). */
async function notifySignupApproved(actorId: string, coachUserId: string, planId: string, eventName: string) {
  if (coachUserId === actorId) return
  try {
    const person = (await loadPeople([coachUserId])).get(coachUserId)
    if (!person) return
    await createTaskNotice(`plan-signup-${planId}`, {
      userId: coachUserId,
      title: 'Your sign-up page is approved',
      message: `The public sign-up page for ${eventName} is approved. While sign-up is open, guests can now sign up.`,
      entityType: 'EventPlan',
      entityId: planId,
      actionUrl: `${planPathFor(person, planId)}/guests`,
    })
  } catch (error) {
    console.error('Sign-up approved notice failed:', error)
  }
}

/** "Approve sign-up page" on /admin/plans/coach-events. Approval stays when the coach edits the page text. */
export async function approveSignupPage(planId: unknown): Promise<ActionResult> {
  const g = await adminGate(true)
  if (!g.ok) return g
  const p = parse(id, planId)
  if (!p.ok) return p
  const plan = await coachPlan(p.data)
  if (!plan) return fail(PLAN_NOT_FOUND)
  if (!plan.event.coachUserId) return fail("This is an organization event: its page doesn't need approval.")
  if (plan.archivedAt) return fail('This plan is archived. Restore it first.')
  const claimed = await prisma.eventPlan.updateMany({
    where: { id: plan.id, signupApprovedAt: null },
    data: { signupApprovedAt: new Date(), signupApprovedById: g.viewer.userId },
  })
  if (claimed.count === 0) return fail('This page is already approved.')
  await audit(g.viewer.userId, 'SIGNUP_APPROVED', 'EventPlan', plan.id, { coachUserId: plan.event.coachUserId })
  await notifySignupApproved(g.viewer.userId, plan.event.coachUserId, plan.id, plan.event.name)
  revalidateEventLists()
  revalidatePlans()
  revalidatePath('/event', 'layout')
  return { ok: true }
}

/** "Take the page offline": clears the approval, so the public page shows "Coming soon" again. */
export async function withdrawSignupApproval(planId: unknown): Promise<ActionResult> {
  const g = await adminGate(true)
  if (!g.ok) return g
  const p = parse(id, planId)
  if (!p.ok) return p
  const plan = await coachPlan(p.data)
  if (!plan) return fail(PLAN_NOT_FOUND)
  if (!plan.event.coachUserId) return fail("This is an organization event: its page doesn't need approval.")
  const claimed = await prisma.eventPlan.updateMany({
    where: { id: plan.id, signupApprovedAt: { not: null } },
    data: { signupApprovedAt: null, signupApprovedById: null },
  })
  if (claimed.count === 0) return fail('This page is not approved.')
  await audit(g.viewer.userId, 'SIGNUP_APPROVAL_WITHDRAWN', 'EventPlan', plan.id, { coachUserId: plan.event.coachUserId })
  revalidateEventLists()
  revalidatePlans()
  revalidatePath('/event', 'layout')
  return { ok: true }
}

/**
 * "Step in as event lead": the admin becomes the plan's event lead through updatePlan (the same checks: active,
 * adult, channels re-synced, PLAN_UPDATED audit), plus an EVENT_LEAD_STEPPED_IN audit row.
 */
export async function stepInAsEventLead(planId: unknown): Promise<ActionResult> {
  const g = await adminGate(true)
  if (!g.ok) return g
  const p = parse(id, planId)
  if (!p.ok) return p
  const plan = await coachPlan(p.data)
  if (!plan) return fail(PLAN_NOT_FOUND)
  if (plan.archivedAt) return fail('This plan is archived. Restore it first.')
  if (plan.eventLeadId === g.viewer.userId) return fail('You are already the event lead.')
  const r = await updatePlan({ planId: plan.id, eventLeadId: g.viewer.userId })
  // updatePlan saves before it syncs the channels: a sync error still means the lead changed.
  const now = await prisma.eventPlan.findUnique({ where: { id: plan.id }, select: { eventLeadId: true } })
  if (now?.eventLeadId !== g.viewer.userId) return r.ok ? fail('The event lead could not be changed. Try again.') : r
  await audit(g.viewer.userId, 'EVENT_LEAD_STEPPED_IN', 'EventPlan', plan.id, { from: plan.eventLeadId, coachUserId: plan.event.coachUserId })
  revalidateEventLists()
  revalidatePlans()
  return r
}

// ============================================
// Admin: approved safeguarding leads (Admin > Users)
// ============================================

const approvalSchema = z.object({ userId: id, approved: z.boolean() })

/** For the tick in Admin > Users: null when the person is under 18 (or not found), so no tick is shown. */
export async function getSafeguardingLeadApproval(
  userId: unknown
): Promise<ActionResult<{ approved: boolean; approvedOn: string | null; approvedByName: string | null } | null>> {
  const g = await adminGate(false)
  if (!g.ok) return g
  const p = parse(id, userId)
  if (!p.ok) return p
  const user = await prisma.user.findUnique({
    where: { id: p.data },
    select: { id: true, role: true, extraRoles: true, safeguardingLeadApprovedAt: true, safeguardingLeadApprovedById: true },
  })
  if (!user) return { ok: true, data: null }
  // Only people who can be on a plan (admin, coach, ambassador logins) get the tick.
  if (![user.role, ...user.extraRoles].some((r) => r === 'ADMIN' || r === 'COACH' || r === 'AMBASSADOR')) return { ok: true, data: null }
  if ((await minorIdsAmong([user.id])).has(user.id)) return { ok: true, data: null }
  const by = user.safeguardingLeadApprovedById ? (await loadPeople([user.safeguardingLeadApprovedById])).get(user.safeguardingLeadApprovedById) : undefined
  return {
    ok: true,
    data: {
      approved: !!user.safeguardingLeadApprovedAt,
      approvedOn: user.safeguardingLeadApprovedAt ? user.safeguardingLeadApprovedAt.toISOString().slice(0, 10) : null,
      approvedByName: by?.name || null,
    },
  }
}

/**
 * Set or clear "Approved safeguarding lead" (adults only). Taking it away doesn't change plans where they are
 * already the lead; on coach events new under-18s are then refused until a lead is approved again.
 */
export async function setSafeguardingLeadApproval(input: unknown): Promise<ActionResult> {
  const g = await adminGate(false)
  if (!g.ok) return g
  const p = parse(approvalSchema, input)
  if (!p.ok) return p
  const { userId, approved } = p.data
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, safeguardingLeadApprovedAt: true } })
  if (!user) return fail('That person is not available. Reload the page and try again.')
  if (approved && (await minorIdsAmong([user.id])).has(user.id)) return fail('A safeguarding lead must be an adult.')
  if (approved === !!user.safeguardingLeadApprovedAt) return { ok: true }
  await prisma.user.update({
    where: { id: user.id },
    data: approved
      ? { safeguardingLeadApprovedAt: new Date(), safeguardingLeadApprovedById: g.viewer.userId }
      : { safeguardingLeadApprovedAt: null, safeguardingLeadApprovedById: null },
  })
  await audit(g.viewer.userId, approved ? 'USER_SAFEGUARDING_LEAD_APPROVED' : 'USER_SAFEGUARDING_LEAD_REMOVED', 'User', user.id, {})
  revalidatePath('/admin/users')
  revalidatePath('/admin/plans/coach-events')
  return { ok: true }
}
