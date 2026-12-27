'use server'

// Event plans: run of show changes (rows, lock, versions, "If something goes wrong").
// Each action: Zod, the viewer from the session, the EVENT_PLANNING flag, plan access, no under-18s and nobody
// viewing as someone else, the lock rules (run-of-show.ts), an audit row, revalidatePath.
// Owners and deciders must be adults on the plan.

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { minorIdsAmong } from '@/lib/event-plans/safeguarding-server'
import { eventPlanningOn, loadPlanAccess, planViewerFromSession, type PlanAccess } from '@/lib/event-plans/server'
import { minorFirstNames, planPeopleIds, rosRights, versionOpenedAt } from '@/lib/event-plans/ros-server'
import { offsetFromDue } from '@/lib/event-plans/dates'
import {
  AUDIENCES, OWNER_NEEDED_AFTER_LOCK, TIME_RE, editMarks, lockProblem, newRowMarks, sortRows, swapPlan,
} from '@/lib/event-plans/run-of-show'
import type { ActionResult, PlanViewer } from '@/lib/event-plans/types'

// ============================================
// Shared (own copy of the helpers in event-plans.ts)
// ============================================

const id = z.string().min(1).max(64)
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a day')
const text = (max: number, label: string) => z.string().trim().min(1, `Add ${label}`).max(max, `Keep it under ${max} characters`)
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))

const NOT_FOUND = 'That plan is not available. Reload the page and try again.'
const NO_RIGHTS = 'You can’t change the run of show.'
const LOCKED_RIGHTS = 'The run of show is locked. Changes now go through the event lead.'
const NOT_ON_PLAN = 'Pick an adult who is on this plan.'

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

function revalidate() {
  revalidatePath('/admin/plans', 'layout')
  revalidatePath('/coach/plans', 'layout')
  revalidatePath('/ambassador/plans', 'layout')
}

type Gate = { ok: true; viewer: PlanViewer } | { ok: false; error: string }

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

async function audit(userId: string, action: string, entityType: string, entityId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { userId, action, entityType, entityId, details: JSON.stringify(details) } })
}

type Editable = { ok: true; access: PlanAccess; locked: boolean } | { ok: false; error: string }

/** Plan access + may this viewer change the run of show now? */
async function editable(viewer: PlanViewer, planId: string): Promise<Editable> {
  const access = await loadPlanAccess(planId, viewer)
  if (!access || access.role === 'MINOR') return fail(NOT_FOUND)
  const rights = rosRights(access, viewer.userId)
  if (!rights.canEdit) return fail(rights.locked ? LOCKED_RIGHTS : NO_RIGHTS)
  return { ok: true, access, locked: rights.locked }
}

/** May this viewer add an "If something goes wrong" entry (editors, and the safeguarding lead before the lock)? */
async function whatIfAddable(viewer: PlanViewer, planId: string): Promise<Editable> {
  const access = await loadPlanAccess(planId, viewer)
  if (!access || access.role === 'MINOR') return fail(NOT_FOUND)
  const rights = rosRights(access, viewer.userId)
  if (!rights.canAddWhatIf) return fail(rights.locked ? LOCKED_RIGHTS : NO_RIGHTS)
  return { ok: true, access, locked: rights.locked }
}

const SENSITIVE_RIGHTS = 'Only an admin, the event lead or the safeguarding lead can change this one.'

/**
 * May this viewer edit or delete this existing entry? Entries whose decider is the safeguarding lead, or that are
 * about under-18s, are for admin, the event lead and the safeguarding lead only (isSensitiveWhatIf).
 */
async function whatIfEditable(
  viewer: PlanViewer,
  w: { planId: string; situation: string; response: string; deciderId: string }
): Promise<Editable> {
  const access = await loadPlanAccess(w.planId, viewer)
  if (!access || access.role === 'MINOR') return fail(NOT_FOUND)
  const rights = rosRights(access, viewer.userId)
  if (!rights.canEditWhatIf(w, await minorFirstNames(access.plan))) {
    if (rights.canEdit) return fail(SENSITIVE_RIGHTS)
    return fail(rights.locked ? LOCKED_RIGHTS : NO_RIGHTS)
  }
  return { ok: true, access, locked: rights.locked }
}

/** An adult on the plan (event lead, safeguarding lead, a team lead or member)? Error text or null. */
async function checkAdultOnPlan(plan: PlanAccess['plan'], userId: string): Promise<string | null> {
  if (!planPeopleIds(plan).includes(userId)) return NOT_ON_PLAN
  if ((await minorIdsAmong([userId])).has(userId)) return 'The person on point must be an adult. Under-18s can be named under Support.'
  return null
}

function checkDay(plan: PlanAccess['plan'], day: string): string | null {
  const off = offsetFromDue(plan.event.startDate.toISOString().slice(0, 10), day)
  if (off < -7 || off > 3) return 'Pick a day from a week before the event to 3 days after.'
  return null
}

// ============================================
// Rows
// ============================================

const rowFields = {
  day: dayKey,
  startTime: z.string().trim().regex(TIME_RE, 'Write the start as 24-hour time, like 08:00 or 17:30'),
  minutes: z.number().int().min(5, 'A row is at least 5 minutes').max(720, 'A row is at most 12 hours'),
  title: text(160, 'what happens'),
  place: optText(120),
  ownerId: id.nullable(),
  support: optText(400),
  notes: optText(1000),
  audiences: z.array(z.enum(AUDIENCES)).max(AUDIENCES.length).default([]),
}

const addSchema = z.object({ planId: id, ...rowFields })

export async function addRosItem(input: z.input<typeof addSchema>): Promise<ActionResult<{ itemId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(addSchema, input)
  if (!p.ok) return p
  const d = p.data
  try {
    const e = await editable(g.viewer, d.planId)
    if (!e.ok) return e
    const { plan } = e.access
    const dayErr = checkDay(plan, d.day)
    if (dayErr) return fail(dayErr)
    if (d.ownerId) {
      const err = await checkAdultOnPlan(plan, d.ownerId)
      if (err) return fail(err)
    } else if (e.locked) return fail(OWNER_NEEDED_AFTER_LOCK)

    const last = await prisma.runOfShowItem.aggregate({ where: { planId: plan.id }, _max: { sortOrder: true } })
    const item = await prisma.runOfShowItem.create({
      data: {
        planId: plan.id,
        day: d.day,
        startTime: d.startTime,
        minutes: d.minutes,
        title: d.title,
        place: d.place,
        ownerId: d.ownerId,
        support: d.support,
        notes: d.notes,
        audiences: Array.from(new Set(d.audiences)),
        sortOrder: (last._max.sortOrder ?? 0) + 1,
        ...newRowMarks(plan.runOfShowVersion),
      },
    })
    await audit(g.viewer.userId, 'ROS_ITEM_ADDED', 'RunOfShowItem', item.id, { planId: plan.id, title: d.title, day: d.day, startTime: d.startTime })
    revalidate()
    return { ok: true, data: { itemId: item.id } }
  } catch (error) {
    console.error('addRosItem failed:', error)
    return fail('The row could not be added. Try again.')
  }
}

const updateSchema = z.object({ itemId: id, ...rowFields })

export async function updateRosItem(input: z.input<typeof updateSchema>): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(updateSchema, input)
  if (!p.ok) return p
  const d = p.data
  try {
    const item = await prisma.runOfShowItem.findUnique({ where: { id: d.itemId } })
    if (!item || item.archivedAt) return fail('That row is gone. Reload the page.')
    const e = await editable(g.viewer, item.planId)
    if (!e.ok) return e
    const { plan } = e.access
    const dayErr = checkDay(plan, d.day)
    if (dayErr) return fail(dayErr)
    if (d.ownerId) {
      // Checked on every save: the owner may have left the plan or the plan's adults may have changed.
      const err = await checkAdultOnPlan(plan, d.ownerId)
      if (err) return fail(err)
    } else if (e.locked) return fail(OWNER_NEEDED_AFTER_LOCK)

    const openedAt = await versionOpenedAt(plan.id, plan.runOfShowVersion)
    const marks = editMarks({ version: plan.runOfShowVersion, row: item, newStart: d.startTime, versionOpenedAt: openedAt })
    await prisma.runOfShowItem.update({
      where: { id: item.id },
      data: {
        day: d.day,
        startTime: d.startTime,
        minutes: d.minutes,
        title: d.title,
        place: d.place,
        ownerId: d.ownerId,
        support: d.support,
        notes: d.notes,
        audiences: Array.from(new Set(d.audiences)),
        ...marks,
      },
    })
    await audit(g.viewer.userId, 'ROS_ITEM_UPDATED', 'RunOfShowItem', item.id, {
      planId: plan.id,
      title: d.title,
      from: { day: item.day, startTime: item.startTime, minutes: item.minutes, ownerId: item.ownerId },
      to: { day: d.day, startTime: d.startTime, minutes: d.minutes, ownerId: d.ownerId },
    })
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('updateRosItem failed:', error)
    return fail('The row could not be saved. Try again.')
  }
}

export async function deleteRosItem(input: { itemId: string }): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ itemId: id }), input)
  if (!p.ok) return p
  try {
    const item = await prisma.runOfShowItem.findUnique({ where: { id: p.data.itemId } })
    if (!item || item.archivedAt) return fail('That row is gone. Reload the page.')
    const e = await editable(g.viewer, item.planId)
    if (!e.ok) return e
    await prisma.runOfShowItem.update({ where: { id: item.id }, data: { archivedAt: new Date() } })
    await audit(g.viewer.userId, 'ROS_ITEM_DELETED', 'RunOfShowItem', item.id, { planId: item.planId, title: item.title, day: item.day, startTime: item.startTime })
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('deleteRosItem failed:', error)
    return fail('The row could not be removed. Try again.')
  }
}

/** Up/down in the running order (see swapPlan in run-of-show.ts). */
export async function moveRosItem(input: { itemId: string; direction: 'up' | 'down' }): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ itemId: id, direction: z.enum(['up', 'down']) }), input)
  if (!p.ok) return p
  try {
    const item = await prisma.runOfShowItem.findUnique({ where: { id: p.data.itemId } })
    if (!item || item.archivedAt) return fail('That row is gone. Reload the page.')
    const e = await editable(g.viewer, item.planId)
    if (!e.ok) return e
    const { plan } = e.access
    const rows = sortRows(await prisma.runOfShowItem.findMany({ where: { planId: plan.id, archivedAt: null } }))
    const i = rows.findIndex((r) => r.id === item.id)
    const j = p.data.direction === 'up' ? i - 1 : i + 1
    if (i < 0 || j < 0 || j >= rows.length) return fail(p.data.direction === 'up' ? 'That row is already first.' : 'That row is already last.')
    const upper = rows[Math.min(i, j)]
    const lower = rows[Math.max(i, j)]
    const plan2 = swapPlan(upper, lower)
    if (!plan2.ok) return plan2
    const byId = new Map(rows.map((r) => [r.id, r]))
    const openedAt = await versionOpenedAt(plan.id, plan.runOfShowVersion)
    await prisma.$transaction(
      plan2.updates.map((u) => {
        const row = byId.get(u.id)!
        const timeMoved = u.startTime !== row.startTime
        return prisma.runOfShowItem.update({
          where: { id: u.id },
          data: {
            startTime: u.startTime,
            sortOrder: u.sortOrder,
            ...(timeMoved ? editMarks({ version: plan.runOfShowVersion, row, newStart: u.startTime, versionOpenedAt: openedAt }) : {}),
          },
        })
      })
    )
    await audit(g.viewer.userId, 'ROS_ITEM_MOVED', 'RunOfShowItem', item.id, { planId: plan.id, direction: p.data.direction, updates: plan2.updates })
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('moveRosItem failed:', error)
    return fail('The row could not be moved. Try again.')
  }
}

// ============================================
// Lock and versions (admin or event lead)
// ============================================

async function leadAccess(viewer: PlanViewer, planId: string): Promise<{ ok: true; access: PlanAccess } | { ok: false; error: string }> {
  const access = await loadPlanAccess(planId, viewer)
  if (!access || access.role === 'MINOR') return fail(NOT_FOUND)
  if (!rosRights(access, viewer.userId).canLock) return fail('Only an admin or the event lead can do this.')
  return { ok: true, access }
}

export async function lockRunOfShow(input: { planId: string }): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ planId: id }), input)
  if (!p.ok) return p
  try {
    const a = await leadAccess(g.viewer, p.data.planId)
    if (!a.ok) return a
    const { plan } = a.access
    if (plan.runOfShowLockedAt) return fail('The run of show is already locked.')
    const rows = await prisma.runOfShowItem.findMany({ where: { planId: plan.id, archivedAt: null }, select: { ownerId: true } })
    const problem = lockProblem(rows)
    if (problem) return fail(problem)
    const r = await prisma.eventPlan.updateMany({
      where: { id: plan.id, runOfShowLockedAt: null },
      data: { runOfShowLockedAt: new Date(), runOfShowLockedById: g.viewer.userId },
    })
    if (r.count === 0) return fail('The run of show is already locked.')
    await audit(g.viewer.userId, 'ROS_LOCKED', 'EventPlan', plan.id, { version: plan.runOfShowVersion })
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('lockRunOfShow failed:', error)
    return fail('The run of show could not be locked. Try again.')
  }
}

export async function saveRosVersion(input: { planId: string }): Promise<ActionResult<{ version: number }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ planId: id }), input)
  if (!p.ok) return p
  try {
    const a = await leadAccess(g.viewer, p.data.planId)
    if (!a.ok) return a
    const { plan } = a.access
    const r = await prisma.eventPlan.updateMany({
      where: { id: plan.id, runOfShowVersion: plan.runOfShowVersion },
      data: { runOfShowVersion: { increment: 1 } },
    })
    if (r.count === 0) return fail('Someone saved a new version just now. Reload the page.')
    const version = plan.runOfShowVersion + 1
    await audit(g.viewer.userId, 'ROS_VERSION_SAVED', 'EventPlan', plan.id, { from: plan.runOfShowVersion, to: version })
    revalidate()
    return { ok: true, data: { version } }
  } catch (error) {
    console.error('saveRosVersion failed:', error)
    return fail('The version could not be saved. Try again.')
  }
}

// ============================================
// First aid contact (admin or event lead)
// ============================================

const firstAidSchema = z
  .object({
    planId: id,
    name: optText(120),
    phone: z
      .string()
      .trim()
      .max(40, 'Keep the phone number under 40 characters')
      .refine((v) => !v || /\d/.test(v), 'Write the phone number with its digits, like (702) 555-0142')
      .nullable()
      .optional()
      .transform((v) => (v ? v : null)),
  })
  .refine((d) => !d.phone || d.name, { message: 'Add the first aider’s name too', path: ['name'] })

/** Set or clear the plan's first aid contact (name and phone). Shown on the run of show; the phone only in print. */
export async function setFirstAidContact(input: z.input<typeof firstAidSchema>): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(firstAidSchema, input)
  if (!p.ok) return p
  const d = p.data
  try {
    const a = await leadAccess(g.viewer, d.planId)
    if (!a.ok) return a
    const { plan } = a.access
    await prisma.eventPlan.update({ where: { id: plan.id }, data: { firstAidName: d.name, firstAidPhone: d.phone } })
    // The phone is kept out of the audit row: only whether one was given.
    await audit(g.viewer.userId, 'ROS_FIRST_AID_SET', 'EventPlan', plan.id, { name: d.name, phoneOnFile: Boolean(d.phone) })
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('setFirstAidContact failed:', error)
    return fail('The first aid contact could not be saved. Try again.')
  }
}

// ============================================
// If something goes wrong
// ============================================

const whatIfFields = {
  situation: text(200, 'the situation'),
  response: text(1000, 'what we do'),
  deciderId: id,
}

async function checkDecider(plan: PlanAccess['plan'], userId: string): Promise<string | null> {
  if (!planPeopleIds(plan).includes(userId)) return NOT_ON_PLAN
  if ((await minorIdsAmong([userId])).has(userId)) return 'The person who decides must be an adult.'
  return null
}

const addWhatIfSchema = z.object({ planId: id, ...whatIfFields })

export async function addWhatIf(input: z.input<typeof addWhatIfSchema>): Promise<ActionResult<{ whatIfId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(addWhatIfSchema, input)
  if (!p.ok) return p
  const d = p.data
  try {
    const e = await whatIfAddable(g.viewer, d.planId)
    if (!e.ok) return e
    const { plan } = e.access
    const err = await checkDecider(plan, d.deciderId)
    if (err) return fail(err)
    const last = await prisma.planWhatIf.aggregate({ where: { planId: plan.id }, _max: { sortOrder: true } })
    const w = await prisma.planWhatIf.create({
      data: { planId: plan.id, situation: d.situation, response: d.response, deciderId: d.deciderId, sortOrder: (last._max.sortOrder ?? 0) + 1 },
    })
    await audit(g.viewer.userId, 'ROS_WHATIF_ADDED', 'PlanWhatIf', w.id, { planId: plan.id, situation: d.situation, deciderId: d.deciderId })
    revalidate()
    return { ok: true, data: { whatIfId: w.id } }
  } catch (error) {
    console.error('addWhatIf failed:', error)
    return fail('That could not be added. Try again.')
  }
}

const updateWhatIfSchema = z.object({ whatIfId: id, ...whatIfFields })

export async function updateWhatIf(input: z.input<typeof updateWhatIfSchema>): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(updateWhatIfSchema, input)
  if (!p.ok) return p
  const d = p.data
  try {
    const w = await prisma.planWhatIf.findUnique({ where: { id: d.whatIfId } })
    if (!w) return fail('That row is gone. Reload the page.')
    const e = await whatIfEditable(g.viewer, w)
    if (!e.ok) return e
    const err = await checkDecider(e.access.plan, d.deciderId)
    if (err) return fail(err)
    await prisma.planWhatIf.update({ where: { id: w.id }, data: { situation: d.situation, response: d.response, deciderId: d.deciderId } })
    await audit(g.viewer.userId, 'ROS_WHATIF_UPDATED', 'PlanWhatIf', w.id, { planId: w.planId, situation: d.situation, deciderId: d.deciderId })
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('updateWhatIf failed:', error)
    return fail('That could not be saved. Try again.')
  }
}

export async function deleteWhatIf(input: { whatIfId: string }): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ whatIfId: id }), input)
  if (!p.ok) return p
  try {
    const w = await prisma.planWhatIf.findUnique({ where: { id: p.data.whatIfId } })
    if (!w) return fail('That row is gone. Reload the page.')
    const e = await whatIfEditable(g.viewer, w)
    if (!e.ok) return e
    await prisma.planWhatIf.delete({ where: { id: w.id } })
    await audit(g.viewer.userId, 'ROS_WHATIF_DELETED', 'PlanWhatIf', w.id, { planId: w.planId, situation: w.situation })
    revalidate()
    return { ok: true }
  } catch (error) {
    console.error('deleteWhatIf failed:', error)
    return fail('That could not be deleted. Try again.')
  }
}
