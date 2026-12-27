'use server'

// Event plans, Phase 3: every change on the Debrief tab (SPEC P3-8, Debrief.dc.html). Rules: src/lib/event-plans/debrief.ts.
// Each action: the EVENT_PLANNING flag, the viewer (not viewing as someone, not under 18), plan access (an
// under-18 on the plan is refused too), Zod, the debrief permissions, an audit row, revalidatePath.
// Under-18 team members are never asked and never answer (Phase 3, Q5).

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { eventDayKey, eventPlanningOn, loadPlanAccess, planTodayFor, planViewerFromSession, type PlanAccess } from '@/lib/event-plans/server'
import { minorIdsAmong } from '@/lib/event-plans/safeguarding-server'
import { canEditTeam } from '@/lib/event-plans/safeguarding'
import { notifyPlanTaskAssigned } from '@/lib/event-plans/notify'
import { liveDebriefNumbers } from '@/lib/event-plans/debrief-server'
import { notifyDebriefAsked, notifyDebriefReminder } from '@/lib/event-plans/debrief-notify'
import { dayKeyInZone, keyToDate, planZone } from '@/lib/event-plans/dates'
import {
  ANSWER_MAX, AUTO_KINDS, GoalRowsSchema, LESSON_MAX, MAX_CUSTOM_GOALS, canAddLesson, canAnswerTeamDebrief, canCloseDebrief, canEditDebrief,
  canRemind, canReopenDebrief, canSetDebriefDetails, lessonTaskDue,
} from '@/lib/event-plans/debrief'
import type { ActionResult, PlanViewer } from '@/lib/event-plans/types'

// ============================================
// Shared (own copy of the helpers in event-plans.ts)
// ============================================

const id = z.string().min(1).max(64)
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
const timeText = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Write the time as 24-hour, like 18:00')
const answer = z.string().trim().max(ANSWER_MAX, `Keep each answer under ${ANSWER_MAX.toLocaleString('en-US')} characters`)

const NOT_FOUND = 'That plan is not available. Reload the page and try again.'
const NO_RIGHTS = 'You can’t change this part of the debrief.'
const CLOSED = 'The debrief is closed. An admin can reopen it.'
const NOT_YET = 'The debrief opens on the event day.'
const LESSON_GONE = 'That lesson is no longer there. Reload the page.'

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

async function audit(userId: string, action: string, entityType: string, entityId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { userId, action, entityType, entityId, details: JSON.stringify(details) } })
}

type Ctx = {
  viewer: PlanViewer
  plan: PlanAccess['plan']
  role: PlanAccess['role']
  today: string
  eventDay: string
  isOpen: boolean
  closed: boolean
  facilitatorId: string | null
  askedAt: Date | null
  canEdit: boolean
}

/** Plan access for the debrief (adults only), with the debrief row's state. */
async function debriefCtx(viewer: PlanViewer, planId: string): Promise<Ctx | null> {
  const access = await loadPlanAccess(planId, viewer)
  if (!access || access.role === 'MINOR') return null
  const { plan, role } = access
  const row = await prisma.planDebrief.findUnique({ where: { planId }, select: { facilitatorId: true, closedAt: true, askedAt: true } })
  const today = planTodayFor(plan)
  const eventDay = eventDayKey(plan.event.startDate)
  const closed = row?.closedAt != null
  const facilitatorId = row?.facilitatorId ?? null
  return {
    viewer, plan, role, today, eventDay, isOpen: today >= eventDay, closed, facilitatorId, askedAt: row?.askedAt ?? null,
    canEdit: canEditDebrief({ role, viewerId: viewer.userId, facilitatorId, closed }),
  }
}

/** Ctx from a lesson id. */
async function lessonCtx(viewer: PlanViewer, lessonId: string) {
  const lesson = await prisma.planLesson.findUnique({ where: { id: lessonId } })
  if (!lesson) return null
  const ctx = await debriefCtx(viewer, lesson.planId)
  if (!ctx) return null
  return { ctx, lesson }
}

function adultIdsOnPlan(plan: PlanAccess['plan']): string[] {
  return Array.from(
    new Set([plan.eventLeadId, plan.safeguardingLeadId, ...plan.teams.flatMap((t) => [t.leadId, ...t.members.map((m) => m.userId)])].filter(
      (x): x is string => Boolean(x)
    ))
  )
}

// ============================================
// Meeting details and goals
// ============================================

const settingsSchema = z.object({
  planId: id,
  heldOn: dayKey.nullable(),
  heldAt: timeText.nullable(),
  facilitatorId: id.nullable(),
})

/** Facilitator and meeting day/time: admin or event lead, also before the event day. */
export async function saveDebriefSettings(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(settingsSchema, input)
  if (!p.ok) return p
  const d = p.data
  const ctx = await debriefCtx(g.viewer, d.planId)
  if (!ctx) return fail(NOT_FOUND)
  if (!canSetDebriefDetails(ctx.role)) return fail(NO_RIGHTS)
  if (ctx.closed) return fail(CLOSED)
  if (d.facilitatorId) {
    if (!adultIdsOnPlan(ctx.plan).includes(d.facilitatorId)) return fail('Pick an adult who is on this plan.')
    if ((await minorIdsAmong([d.facilitatorId])).has(d.facilitatorId)) return fail('The facilitator must be an adult.')
  }
  const data = { heldOn: d.heldOn, heldAt: d.heldAt, facilitatorId: d.facilitatorId }
  await prisma.planDebrief.upsert({ where: { planId: d.planId }, create: { planId: d.planId, ...data }, update: data })
  await audit(g.viewer.userId, 'PLAN_DEBRIEF_SETTINGS', 'EventPlan', d.planId, data)
  revalidate()
  return { ok: true }
}

const goalsSchema = z.object({ planId: id, goals: GoalRowsSchema })

/**
 * Goals vs results: the typed goals and notes, plus up to 8 rows of your own. The four automatic rows are
 * always kept and their results are never stored (they fill themselves).
 */
export async function saveDebriefGoals(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(goalsSchema, input)
  if (!p.ok) return p
  const d = p.data
  const ctx = await debriefCtx(g.viewer, d.planId)
  if (!ctx) return fail(NOT_FOUND)
  if (ctx.closed) return fail(CLOSED)
  if (!ctx.isOpen) return fail(NOT_YET)
  if (!ctx.canEdit) return fail(NO_RIGHTS)
  const autos = AUTO_KINDS.map((k) => {
    const r = d.goals.find((x) => x.auto === k)
    return { id: `auto-${k.toLowerCase()}`, measure: r?.measure ?? k, goal: r?.goal ?? '', result: '', note: r?.note || null, auto: k }
  })
  const custom = d.goals.filter((x) => !x.auto)
  if (custom.length > MAX_CUSTOM_GOALS) return fail(`Up to ${MAX_CUSTOM_GOALS} rows of your own`)
  const goals = [...autos, ...custom.map((x) => ({ ...x, note: x.note || null, auto: null }))]
  await prisma.planDebrief.upsert({ where: { planId: d.planId }, create: { planId: d.planId, goals }, update: { goals } })
  await audit(g.viewer.userId, 'PLAN_DEBRIEF_GOALS', 'EventPlan', d.planId, { rows: goals.length })
  revalidate()
  return { ok: true }
}

// ============================================
// Team forms
// ============================================

/** "Ask teams for feedback": once. A notice to each team's lead and adult members. */
export async function askTeamsForDebrief(input: unknown): Promise<ActionResult<{ sent: number }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ planId: id }), input)
  if (!p.ok) return p
  const ctx = await debriefCtx(g.viewer, p.data.planId)
  if (!ctx) return fail(NOT_FOUND)
  if (ctx.closed) return fail(CLOSED)
  if (!ctx.isOpen) return fail(NOT_YET)
  if (!ctx.canEdit) return fail(NO_RIGHTS)
  if (ctx.askedAt) return fail('The teams were already asked. Use "Send a reminder" on a team that hasn’t answered.')
  const now = new Date()
  // Only the first press wins (two people pressing at once ask once).
  const row = await prisma.planDebrief.upsert({ where: { planId: ctx.plan.id }, create: { planId: ctx.plan.id }, update: {} })
  const claimed = await prisma.planDebrief.updateMany({ where: { id: row.id, askedAt: null }, data: { askedAt: now } })
  if (!claimed.count) return fail('The teams were already asked.')
  const sent = await notifyDebriefAsked(g.viewer.userId, {
    planId: ctx.plan.id,
    eventName: ctx.plan.event.name,
    teams: ctx.plan.teams.map((t) => ({ id: t.id, name: t.name, peopleIds: [t.leadId, ...t.members.map((m) => m.userId)] })),
  })
  await audit(g.viewer.userId, 'PLAN_DEBRIEF_ASKED', 'EventPlan', ctx.plan.id, { notices: sent })
  revalidate()
  return { ok: true, data: { sent } }
}

/** "Send {lead} a reminder": at most once a day per team. */
export async function remindTeamDebrief(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ teamId: id }), input)
  if (!p.ok) return p
  const team = await prisma.planTeam.findUnique({ where: { id: p.data.teamId }, select: { planId: true } })
  if (!team) return fail(NOT_FOUND)
  const ctx = await debriefCtx(g.viewer, team.planId)
  if (!ctx) return fail(NOT_FOUND)
  const t = ctx.plan.teams.find((x) => x.id === p.data.teamId)
  if (!t) return fail(NOT_FOUND)
  if (ctx.closed) return fail(CLOSED)
  const leadRow = await prisma.planTeamDebrief.findUnique({ where: { teamId_userId: { teamId: t.id, userId: t.leadId } } })
  const zone = planZone(ctx.plan)
  const allowed = canRemind({
    canEdit: ctx.canEdit,
    viewerId: g.viewer.userId,
    leadId: t.leadId,
    askedAt: ctx.askedAt?.toISOString() ?? null,
    leadSent: Boolean(leadRow?.submittedAt),
    lastReminderDay: leadRow?.lastReminderAt ? dayKeyInZone(zone, leadRow.lastReminderAt) : null,
    todayKey: ctx.today,
  })
  if (!allowed) {
    if (leadRow?.lastReminderAt && dayKeyInZone(zone, leadRow.lastReminderAt) === ctx.today) return fail('A reminder already went today. Try again tomorrow.')
    return fail(NO_RIGHTS)
  }
  const now = new Date()
  await prisma.planTeamDebrief.upsert({
    where: { teamId_userId: { teamId: t.id, userId: t.leadId } },
    create: { planId: ctx.plan.id, teamId: t.id, userId: t.leadId, lastReminderAt: now },
    update: { lastReminderAt: now },
  })
  await notifyDebriefReminder(g.viewer.userId, { planId: ctx.plan.id, eventName: ctx.plan.event.name, teamId: t.id, teamName: t.name, leadId: t.leadId })
  await audit(g.viewer.userId, 'PLAN_DEBRIEF_REMINDER', 'PlanTeam', t.id, { leadId: t.leadId })
  revalidate()
  return { ok: true }
}

const teamFormSchema = z.object({
  teamId: id,
  wentWell: answer,
  toChange: answer,
  toKeep: answer,
  numbersNote: answer,
  send: z.boolean(),
})

/**
 * "Save draft" or "Send" the viewer's own answer for a team they're an adult lead or member of. A sent form can
 * be edited until the debrief is closed (it stays sent).
 */
export async function saveTeamDebrief(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(teamFormSchema, input)
  if (!p.ok) return p
  const d = p.data
  const team = await prisma.planTeam.findUnique({ where: { id: d.teamId }, select: { planId: true } })
  if (!team) return fail(NOT_FOUND)
  const ctx = await debriefCtx(g.viewer, team.planId)
  if (!ctx) return fail(NOT_FOUND)
  const t = ctx.plan.teams.find((x) => x.id === d.teamId)
  if (!t) return fail(NOT_FOUND)
  if (ctx.closed) return fail(CLOSED)
  if (!ctx.isOpen) return fail(NOT_YET)
  const minor = (await minorIdsAmong([g.viewer.userId])).has(g.viewer.userId)
  const ok = canAnswerTeamDebrief({
    role: ctx.role, viewerId: g.viewer.userId, viewerIsMinor: minor,
    team: { leadId: t.leadId, memberIds: t.members.map((m) => m.userId) }, isOpen: ctx.isOpen, closed: ctx.closed,
  })
  if (!ok) return fail(NO_RIGHTS)
  if (d.send) {
    if (!d.wentWell) return fail('Say what went well.')
    if (!d.toChange) return fail('Say what to change.')
    if (!d.toKeep) return fail('Say what to keep.')
  }
  const existing = await prisma.planTeamDebrief.findUnique({ where: { teamId_userId: { teamId: t.id, userId: g.viewer.userId } }, select: { submittedAt: true } })
  const submittedAt = existing?.submittedAt ?? (d.send ? new Date() : null)
  const data = {
    wentWell: d.wentWell || null,
    toChange: d.toChange || null,
    toKeep: d.toKeep || null,
    numbersNote: d.numbersNote || null,
    submittedAt,
  }
  await prisma.planTeamDebrief.upsert({
    where: { teamId_userId: { teamId: t.id, userId: g.viewer.userId } },
    create: { planId: ctx.plan.id, teamId: t.id, userId: g.viewer.userId, ...data },
    update: data,
  })
  await audit(g.viewer.userId, d.send || existing?.submittedAt ? 'PLAN_DEBRIEF_SENT' : 'PLAN_DEBRIEF_DRAFT', 'PlanTeam', t.id, { isLead: t.leadId === g.viewer.userId })
  revalidate()
  return { ok: true }
}

// ============================================
// Lessons
// ============================================

const lessonFields = {
  text: z.string().trim().min(1, 'Write the lesson').max(LESSON_MAX, `Keep the lesson under ${LESSON_MAX} characters`),
  kind: z.enum(['TASK_NOTE', 'NEW_TASK', 'DECISION']),
  teamId: id.nullable(),
  taskTitle: z.string().trim().max(200).nullable(),
  offsetDays: z.number().int().min(-365, 'Pick a day within a year of the event').max(365, 'Pick a day within a year of the event').nullable(),
  includeInTemplate: z.boolean(),
}

/** Kind-specific checks; the cleaned fields or an error. */
async function lessonData(
  ctx: Ctx,
  d: { kind: 'TASK_NOTE' | 'NEW_TASK' | 'DECISION'; teamId: string | null; taskTitle: string | null; offsetDays: number | null }
): Promise<{ ok: true; teamId: string | null; taskTitle: string | null; offsetDays: number | null } | { ok: false; error: string }> {
  const team = d.teamId ? ctx.plan.teams.find((t) => t.id === d.teamId) ?? null : null
  if (d.teamId && !team) return fail('Pick a team on this plan.')
  if (!canAddLesson({ canEdit: ctx.canEdit, viewerId: ctx.viewer.userId, teamLeadId: team?.leadId ?? null, closed: ctx.closed })) return fail(NO_RIGHTS)
  if (d.kind === 'TASK_NOTE') {
    if (!d.taskTitle) return fail('Pick the task this note belongs to.')
    const task = await prisma.task.findFirst({ where: { projectId: ctx.plan.projectId, title: d.taskTitle, archivedAt: null }, select: { planTeamId: true } })
    if (!task) return fail('Pick one of this plan’s tasks.')
    return { ok: true, teamId: d.teamId ?? task.planTeamId, taskTitle: d.taskTitle, offsetDays: null }
  }
  if (d.kind === 'NEW_TASK') {
    if (!team) return fail('Pick the team that will do the task.')
    if (d.offsetDays === null) return fail('Say when the task is due.')
    return { ok: true, teamId: team.id, taskTitle: null, offsetDays: d.offsetDays }
  }
  return { ok: true, teamId: team?.id ?? null, taskTitle: null, offsetDays: null }
}

const addLessonSchema = z.object({ planId: id, ...lessonFields })

export async function addLesson(input: unknown): Promise<ActionResult<{ lessonId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(addLessonSchema, input)
  if (!p.ok) return p
  const d = p.data
  const ctx = await debriefCtx(g.viewer, d.planId)
  if (!ctx) return fail(NOT_FOUND)
  if (ctx.closed) return fail(CLOSED)
  if (!ctx.isOpen) return fail(NOT_YET)
  const c = await lessonData(ctx, d)
  if (!c.ok) return c
  const last = await prisma.planLesson.findFirst({ where: { planId: d.planId }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } })
  const row = await prisma.planLesson.create({
    data: {
      planId: d.planId, text: d.text, kind: d.kind, teamId: c.teamId, taskTitle: c.taskTitle, offsetDays: c.offsetDays,
      includeInTemplate: d.includeInTemplate, createdById: g.viewer.userId, sortOrder: (last?.sortOrder ?? 0) + 1,
    },
    select: { id: true },
  })
  await audit(g.viewer.userId, 'PLAN_LESSON_ADDED', 'PlanLesson', row.id, { planId: d.planId, kind: d.kind })
  revalidate()
  return { ok: true, data: { lessonId: row.id } }
}

/** May the viewer change this lesson? Plan-level editors, or the lead of its team. */
function mayEditLesson(ctx: Ctx, lesson: { teamId: string | null }): boolean {
  if (ctx.closed) return false
  if (ctx.canEdit) return true
  const team = lesson.teamId ? ctx.plan.teams.find((t) => t.id === lesson.teamId) : null
  return Boolean(team && team.leadId === ctx.viewer.userId)
}

const updateLessonSchema = z.object({ lessonId: id, ...lessonFields })

/** A lesson already turned into a task or decision keeps its kind (the task / decision stays as made). */
export async function updateLesson(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(updateLessonSchema, input)
  if (!p.ok) return p
  const d = p.data
  const found = await lessonCtx(g.viewer, d.lessonId)
  if (!found) return fail(LESSON_GONE)
  const { ctx, lesson } = found
  if (ctx.closed) return fail(CLOSED)
  if (!mayEditLesson(ctx, lesson)) return fail(NO_RIGHTS)
  if ((lesson.taskId || lesson.decisionId) && d.kind !== lesson.kind) return fail('This lesson is already a task or a decision, so its kind stays.')
  const c = await lessonData(ctx, d)
  if (!c.ok) return c
  await prisma.planLesson.update({
    where: { id: lesson.id },
    data: { text: d.text, kind: d.kind, teamId: c.teamId, taskTitle: c.taskTitle, offsetDays: c.offsetDays, includeInTemplate: d.includeInTemplate },
  })
  await audit(g.viewer.userId, 'PLAN_LESSON_UPDATED', 'PlanLesson', lesson.id, { kind: d.kind, includeInTemplate: d.includeInTemplate })
  revalidate()
  return { ok: true }
}

const lessonTickSchema = z.object({ lessonId: id, includeInTemplate: z.boolean() })

/** The "Use in template" tick on its own (the tick boxes in section 5); the same rights as editing the lesson. */
export async function setLessonInTemplate(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(lessonTickSchema, input)
  if (!p.ok) return p
  const d = p.data
  const found = await lessonCtx(g.viewer, d.lessonId)
  if (!found) return fail(LESSON_GONE)
  const { ctx, lesson } = found
  if (ctx.closed) return fail(CLOSED)
  if (!mayEditLesson(ctx, lesson)) return fail(NO_RIGHTS)
  await prisma.planLesson.update({ where: { id: lesson.id }, data: { includeInTemplate: d.includeInTemplate } })
  await audit(g.viewer.userId, 'PLAN_LESSON_UPDATED', 'PlanLesson', lesson.id, { includeInTemplate: d.includeInTemplate })
  revalidate()
  return { ok: true }
}

/** Deleting a lesson keeps any task or decision made from it. */
export async function deleteLesson(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ lessonId: id }), input)
  if (!p.ok) return p
  const found = await lessonCtx(g.viewer, p.data.lessonId)
  if (!found) return fail(LESSON_GONE)
  const { ctx, lesson } = found
  if (ctx.closed) return fail(CLOSED)
  if (!mayEditLesson(ctx, lesson)) return fail(NO_RIGHTS)
  await prisma.planLesson.delete({ where: { id: lesson.id } })
  await audit(g.viewer.userId, 'PLAN_LESSON_DELETED', 'PlanLesson', lesson.id, { planId: lesson.planId, text: lesson.text.slice(0, 80) })
  revalidate()
  return { ok: true }
}

/**
 * "Make it a task now" (NEW_TASK): a plan task owned by the team lead, due offsetDays from the event day. The
 * same checks as addPlanTask in event-plans.ts (canEditTeam, an active owner on the team), copied here.
 */
export async function lessonToTask(input: unknown): Promise<ActionResult<{ taskId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ lessonId: id }), input)
  if (!p.ok) return p
  const found = await lessonCtx(g.viewer, p.data.lessonId)
  if (!found) return fail(LESSON_GONE)
  const { ctx, lesson } = found
  if (ctx.closed) return fail(CLOSED)
  if (lesson.kind !== 'NEW_TASK') return fail('Only a "New task" lesson becomes a task.')
  if (lesson.taskId) return fail('This lesson is already a task.')
  const team = lesson.teamId ? ctx.plan.teams.find((t) => t.id === lesson.teamId) : null
  if (!team) return fail('Pick the team that will do the task, then try again.')
  if (lesson.offsetDays === null) return fail('Say when the task is due, then try again.')
  if (!canEditTeam(ctx.role, g.viewer.userId, team.leadId)) return fail(NO_RIGHTS)
  const lead = await prisma.user.findFirst({ where: { id: team.leadId, status: 'ACTIVE' }, select: { role: true, extraRoles: true } })
  if (!lead || ![lead.role, ...lead.extraRoles].some((r) => r === 'ADMIN' || r === 'COACH' || r === 'AMBASSADOR')) {
    return fail('The team lead’s account isn’t active. Pick a new lead on Teams & tasks first.')
  }

  const dueDate = keyToDate(lessonTaskDue(ctx.eventDay, lesson.offsetDays))
  const title = lesson.text.length > 200 ? `${lesson.text.slice(0, 197)}...` : lesson.text
  const task = await prisma.$transaction(async (tx) => {
    // Claim the lesson first so two presses make one task.
    const claim = await tx.planLesson.updateMany({ where: { id: lesson.id, taskId: null }, data: { taskId: 'pending' } })
    if (!claim.count) return null
    const t = await tx.task.create({
      data: {
        title,
        description: 'From the debrief.',
        projectId: ctx.plan.projectId,
        planTeamId: team.id,
        assigneeId: team.leadId,
        createdById: g.viewer.userId,
        assignedById: g.viewer.userId,
        dueOffsetDays: lesson.offsetDays,
        dueDate,
      },
      select: { id: true, title: true, dueDate: true },
    })
    await tx.planLesson.update({ where: { id: lesson.id }, data: { taskId: t.id } })
    await tx.auditLog.create({
      data: { userId: g.viewer.userId, action: 'TASK_CREATED', entityType: 'Task', entityId: t.id, details: JSON.stringify({ title, planId: ctx.plan.id, fromLessonId: lesson.id }) },
    })
    return t
  })
  if (!task) return fail('This lesson is already a task.')
  await notifyPlanTaskAssigned(g.viewer.userId, team.leadId, task)
  revalidate()
  return { ok: true, data: { taskId: task.id } }
}

/** "Log as decision" (DECISION): a PlanDecision decided by the viewer, today. Team decisions: also that team's lead. */
export async function lessonToDecision(input: unknown): Promise<ActionResult<{ decisionId: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ lessonId: id }), input)
  if (!p.ok) return p
  const found = await lessonCtx(g.viewer, p.data.lessonId)
  if (!found) return fail(LESSON_GONE)
  const { ctx, lesson } = found
  if (ctx.closed) return fail(CLOSED)
  if (lesson.kind !== 'DECISION') return fail('Only a "Decision" lesson is logged as a decision.')
  if (lesson.decisionId) return fail('This lesson is already logged as a decision.')
  const team = lesson.teamId ? ctx.plan.teams.find((t) => t.id === lesson.teamId) ?? null : null
  const allowed = team ? canEditTeam(ctx.role, g.viewer.userId, team.leadId) : ctx.role === 'ADMIN' || ctx.role === 'EVENT_LEAD'
  if (!allowed) return fail(NO_RIGHTS)
  const row = await prisma.$transaction(async (tx) => {
    const claim = await tx.planLesson.updateMany({ where: { id: lesson.id, decisionId: null }, data: { decisionId: 'pending' } })
    if (!claim.count) return null
    const dec = await tx.planDecision.create({
      data: { planId: ctx.plan.id, teamId: team?.id ?? null, decision: lesson.text, decidedById: g.viewer.userId, decidedOn: ctx.today, createdById: g.viewer.userId },
      select: { id: true },
    })
    await tx.planLesson.update({ where: { id: lesson.id }, data: { decisionId: dec.id } })
    await tx.auditLog.create({
      data: { userId: g.viewer.userId, action: 'PLAN_DECISION', entityType: 'PlanDecision', entityId: dec.id, details: JSON.stringify({ planId: ctx.plan.id, teamId: team?.id ?? null, fromLessonId: lesson.id }) },
    })
    return dec
  })
  if (!row) return fail('This lesson is already logged as a decision.')
  revalidate()
  return { ok: true, data: { decisionId: row.id } }
}

// ============================================
// Close and reopen
// ============================================

/** Event lead or admin: freezes the numbers, completes the DEBRIEF milestone; the forms become read-only. */
export async function closeDebrief(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ planId: id }), input)
  if (!p.ok) return p
  const ctx = await debriefCtx(g.viewer, p.data.planId)
  if (!ctx) return fail(NOT_FOUND)
  if (ctx.closed) return fail('The debrief is already closed.')
  if (!ctx.isOpen) return fail(NOT_YET)
  if (!canCloseDebrief({ role: ctx.role, isOpen: ctx.isOpen, closed: ctx.closed })) return fail(NO_RIGHTS)
  const snapshot = await liveDebriefNumbers(ctx.plan.id)
  const now = new Date()
  const done = await prisma.$transaction(async (tx) => {
    const row = await tx.planDebrief.upsert({ where: { planId: ctx.plan.id }, create: { planId: ctx.plan.id }, update: {} })
    const claim = await tx.planDebrief.updateMany({ where: { id: row.id, closedAt: null }, data: { closedAt: now, closedById: g.viewer.userId, snapshot } })
    if (!claim.count) return false
    // The DEBRIEF milestone: a direct, guarded update (only this plan's project, only if not done yet).
    await tx.projectMilestone.updateMany({ where: { projectId: ctx.plan.projectId, fixedKind: 'DEBRIEF', completedAt: null }, data: { completedAt: now } })
    await tx.auditLog.create({
      data: { userId: g.viewer.userId, action: 'PLAN_DEBRIEF_CLOSED', entityType: 'EventPlan', entityId: ctx.plan.id, details: JSON.stringify(snapshot) },
    })
    return true
  })
  if (!done) return fail('The debrief is already closed.')
  revalidate()
  return { ok: true }
}

/** Admins only. The numbers go live again; the DEBRIEF milestone stays completed. */
export async function reopenDebrief(input: unknown): Promise<ActionResult> {
  const g = await gate()
  if (!g.ok) return g
  const p = parse(z.object({ planId: id }), input)
  if (!p.ok) return p
  const ctx = await debriefCtx(g.viewer, p.data.planId)
  if (!ctx) return fail(NOT_FOUND)
  if (!canReopenDebrief({ role: ctx.role, closed: ctx.closed })) return fail(ctx.closed ? NO_RIGHTS : 'The debrief is open.')
  await prisma.planDebrief.update({ where: { planId: ctx.plan.id }, data: { closedAt: null, closedById: null, snapshot: Prisma.DbNull } })
  await audit(g.viewer.userId, 'PLAN_DEBRIEF_REOPENED', 'EventPlan', ctx.plan.id, {})
  revalidate()
  return { ok: true }
}
