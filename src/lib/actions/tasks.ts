'use server'

import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import type { Option, TaskView, TaskWithPerson } from '@/lib/tasks/core'
import { prisma } from '@/lib/prisma'
import { isFeatureEnabled } from '@/lib/actions/feature-config'
import { projectsForUser } from '@/lib/time-entries'
import {
  ASSIGNABLE_ROLES, canManageTask, commentRecipients, compareTasks, isSetter, setterOf, dueDateFromInput, dueKey, groupOf,
  historyLine, historyNamesActor, isTaskGroup, myListWhere, recentDoneSince, statusChange, waitingChange, type TaskGroup,
} from '@/lib/tasks/core'
import {
  NOT_ARCHIVED, PERSON_SELECT, PROGRAM_OPTIONS_QUERY, TASK_INCLUDE, checkAssignee, loadPeople, notifyAssigned, notifyComment, releaseWaitingOn,
  displayName, lastUpdates, linkedFor, mayEditTask, viewerLinkedIds, personName, requireTaskViewer, toViews, viewerToday,
  isMinorUser, minorSafeTexts, minorWaitingTexts, type Viewer,
} from '@/lib/tasks/server'
import { MINOR_TEXT_LOCKED, minorTextEdit, withMinorLocks, type MinorLocks } from '@/lib/tasks/minor-edits'
import { stripContactText } from '@/lib/event-plans/safeguarding'
import { notifyBlockerDone } from '@/lib/event-plans/notify'

// Who may do what (rules in src/lib/tasks/core.ts, tested):
// - Admins (ADMIN view), and coaches and ambassadors (current view) with PROJECT_MANAGEMENT, have a
//   My tasks list: tasks assigned to them, or that they added for nobody in particular.
// - The assignee and the person who set a task change its status, waiting flag, notes and comments.
//   Only the person who set it (or an admin) re-assigns it, archives it or changes its details.
// - Giving tasks (A1): admins to any active coach or ambassador; coaches to their own ambassadors.
// - An admin viewing as someone can read but never change anything (every write checks).

const TRACKER_ROLES = ['COACH', 'AMBASSADOR']

function revalidate() {
  revalidatePath('/coach/tasks')
  revalidatePath('/ambassador/tasks')
  revalidatePath('/admin/tasks')
  revalidatePath('/admin/my-tasks')
  revalidatePath('/coach/time')
  revalidatePath('/ambassador/time')
}

const NOT_FOUND = 'That task is not available. Reload the page and try again.'

// ============================================
// Views
// ============================================

export type { Option, TaskView, TaskWithPerson } from '@/lib/tasks/core'

// ============================================
// My tasks (admin / coach / ambassador)
// ============================================

export interface RunningTimer {
  entryId: string
  description: string | null
  startTime: string
  projectName: string | null
  task: { id: string; group: TaskGroup; programName: string | null; dueDate: string | null } | null
}

export interface AssigneeOption {
  id: string
  name: string
  roleLabel: string
  email: string
}

export interface MyTasks {
  readOnly: boolean
  viewerId: string
  isAdmin: boolean
  /** Under 18: fields whose text was stripped for her (notesLocked / waitingLocked on each task) are read-only. */
  viewerIsMinor: boolean
  /** TIME_CLOCK on (coaches and ambassadors): rows get a Start button and the running timer shows. */
  canTime: boolean
  /** "Today" in the person's zone, yyyy-MM-dd, for due labels and grouping. */
  today: string
  asOf: string
  /** Open tasks, plus the ones finished in the last 7 days. */
  tasks: (TaskView & MinorLocks)[]
  /** Done tasks older than 7 days, loaded with "Show older". */
  olderDoneCount: number
  running: RunningTimer | null
  projects: { shared: Option[]; mine: Option[] }
  programs: Option[]
  /** Coaches (COACH view): their ambassadors, for "Assign a task". Empty for everyone else. */
  team: AssigneeOption[]
  /** "Given by me": tasks the viewer set for someone else (open, plus finished in the last 7 days). */
  given: TaskWithPerson[]
}

export async function getMyTasks(timeZone?: string) {
  const gate = await requireTaskViewer({ write: false })
  if (!gate.ok) return { error: gate.error }
  const { viewer } = gate

  const now = new Date()
  const since = recentDoneSince(now)
  const mine = { ...myListWhere(viewer.id), ...NOT_ARCHIVED }
  const [open, done, olderDoneCount, projects, programs, timeOn, today, team, givenRows, viewerIsMinor] = await Promise.all([
    prisma.task.findMany({ where: { ...mine, status: { not: 'COMPLETED' } }, include: TASK_INCLUDE }),
    prisma.task.findMany({
      // AND, not a spread: myListWhere is itself an OR.
      where: { AND: [mine, { status: 'COMPLETED' }, { OR: [{ completedAt: { gte: since } }, { completedAt: null, updatedAt: { gte: since } }] }] },
      include: TASK_INCLUDE,
      orderBy: { completedAt: 'desc' },
      take: 200,
    }),
    prisma.task.count({ where: { AND: [mine, { status: 'COMPLETED' }, { OR: [{ completedAt: { lt: since } }, { completedAt: null, updatedAt: { lt: since } }] }] } }),
    prisma.project.findMany({
      where: projectsForUser(viewer.id, viewer.role),
      select: { id: true, name: true, isShared: true },
      orderBy: { name: 'asc' },
    }),
    prisma.coachProgram.findMany(PROGRAM_OPTIONS_QUERY),
    TRACKER_ROLES.includes(viewer.role) ? isFeatureEnabled('TIME_CLOCK', viewer.role, viewer.id) : Promise.resolve(false),
    viewerToday(viewer.id, timeZone),
    coachTeam(viewer),
    prisma.task.findMany({
      where: {
        AND: [
          // Set by the viewer: created by them, or given on by them.
          { OR: [{ createdById: viewer.id }, { assignedById: viewer.id }] },
          { assigneeId: { not: null } },
          { assigneeId: { not: viewer.id } },
          NOT_ARCHIVED,
          { OR: [{ status: { not: 'COMPLETED' } }, { completedAt: { gte: since } }] },
        ],
      },
      include: TASK_INCLUDE,
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 200,
    }),
    viewer.isAdmin ? Promise.resolve(false) : isMinorUser(viewer.id),
  ])

  const running = timeOn
    ? await prisma.timeEntry.findFirst({
        where: { userId: viewer.id, endTime: null },
        include: { project: { select: { name: true } }, task: { include: { program: { select: { name: true } } } } },
      })
    : null

  const tasks = withMinorLocks([...open, ...done], await toViews([...open, ...done], viewer))
  tasks.sort(compareTasks)
  // Safeguarding: only tasks the viewer could still give to that person (an admin may have moved one on).
  const stillMine = await viewerLinkedIds(givenRows, viewer.id)
  const given = await withPeople(givenRows.filter((t) => stillMine.has(t.id)), viewer)

  const data: MyTasks = {
    readOnly: viewer.readOnly,
    viewerId: viewer.id,
    isAdmin: viewer.isAdmin,
    viewerIsMinor,
    canTime: timeOn,
    today,
    asOf: now.toISOString(),
    tasks,
    olderDoneCount,
    running: running
      ? {
          entryId: running.id,
          description: running.description,
          startTime: running.startTime.toISOString(),
          projectName: running.project?.name ?? null,
          task: running.task
            ? {
                id: running.task.id,
                group: groupOf(running.task.status),
                programName: running.task.program?.name ?? null,
                dueDate: running.task.dueDate?.toISOString() ?? null,
              }
            : null,
        }
      : null,
    projects: {
      shared: projects.filter((p) => p.isShared).map(({ id, name }) => ({ id, name })),
      mine: projects.filter((p) => !p.isShared).map(({ id, name }) => ({ id, name })),
    },
    programs,
    team,
    given,
  }
  return data
}

type Row = Parameters<typeof toViews>[0][number]

/** Views plus who it is for, who set it and the last update. */
async function withPeople(rows: Row[], viewer: Viewer): Promise<TaskWithPerson[]> {
  const [views, people, updates] = await Promise.all([
    toViews(rows, viewer),
    loadPeople(rows.flatMap((t) => [t.assigneeId, setterOf(t)])),
    lastUpdates(rows.map((t) => t.id)),
  ])
  return views.map((v) => ({
    ...v,
    assigneeName: v.assigneeId ? displayName(people.get(v.assigneeId)) : 'Nobody',
    creatorName: displayName(people.get(setterOf(v))),
    lastUpdate: updates.get(v.id) ?? null,
  }))
}

/**
 * One task for the panel, opened from a link (?task=<id>, e.g. a notice) even when it isn't in the
 * list on screen. Anyone who may see it: the assignee, the person who set it, or an admin.
 */
export async function getTaskView(taskId: unknown) {
  const gate = await requireTaskViewer({ write: false })
  if (!gate.ok) return { error: gate.error }
  const id = z.string().cuid().safeParse(taskId)
  if (!id.success) return { error: NOT_FOUND }
  const task = await prisma.task.findUnique({ where: { id: id.data }, include: TASK_INCLUDE })
  if (!task || task.archivedAt || !(await mayEditTask(task, gate.viewer))) return { error: NOT_FOUND }
  const [view] = withMinorLocks([task], await withPeople([task], gate.viewer))
  return { task: view }
}

/** A coach's own active ambassadors (COACH view only). */
async function coachTeam(viewer: Viewer): Promise<AssigneeOption[]> {
  if (!viewer.coachProfileId) return []
  const users = await prisma.user.findMany({
    where: { status: 'ACTIVE', ambassadorProfile: { coachId: viewer.coachProfileId } },
    select: PERSON_SELECT,
    orderBy: { email: 'asc' },
    take: 500,
  })
  // Coaches pick their ambassadors by name; their email isn't needed here, so it's left out (QA 2026-12-27).
  return users.map((u) => ({ ...assigneeOption(u), email: '' })).sort((a, b) => a.name.localeCompare(b.name))
}

/** "Show older" on the Done tab: finished more than 7 days ago, newest first. */
export async function getOlderDoneTasks(input: unknown) {
  const gate = await requireTaskViewer({ write: false })
  if (!gate.ok) return { error: gate.error, tasks: [] as (TaskView & MinorLocks)[] }
  const skip = z.object({ skip: z.number().int().min(0).max(10_000) }).catch({ skip: 0 }).parse(input).skip
  const since = recentDoneSince(new Date())
  const rows = await prisma.task.findMany({
    where: {
      AND: [
        myListWhere(gate.viewer.id),
        NOT_ARCHIVED,
        { status: 'COMPLETED' },
        { OR: [{ completedAt: { lt: since } }, { completedAt: null, updatedAt: { lt: since } }] },
      ],
    },
    include: TASK_INCLUDE,
    orderBy: [{ completedAt: 'desc' }, { updatedAt: 'desc' }],
    skip,
    take: 50,
  })
  return { tasks: withMinorLocks(rows, await toViews(rows, gate.viewer)) }
}

// ============================================
// The task panel: comments and history
// ============================================

export interface TaskComment {
  id: string
  authorName: string
  mine: boolean
  body: string
  createdAt: string
}

export interface TaskHistoryLine {
  id: string
  /** Null: the line names whoever it is about itself (shown as written, nothing in front). */
  who: string | null
  text: string
  at: string
}

export interface TaskDetail {
  comments: TaskComment[]
  history: TaskHistoryLine[]
  assigneeName: string
  creatorName: string
}

/** Comments and history for the panel. Anyone who may see the task (assignee, the person who set it, admins). */
export async function getTaskDetail(taskId: unknown) {
  const gate = await requireTaskViewer({ write: false })
  if (!gate.ok) return { error: gate.error }
  const id = z.string().cuid().safeParse(taskId)
  if (!id.success) return { error: NOT_FOUND }
  const task = await prisma.task.findUnique({ where: { id: id.data } })
  if (!task || !(await mayEditTask(task, gate.viewer))) return { error: NOT_FOUND }

  const [comments, events] = await Promise.all([
    prisma.taskComment.findMany({ where: { taskId: task.id }, orderBy: { createdAt: 'asc' }, take: 200 }),
    prisma.auditLog.findMany({ where: { entityType: 'Task', entityId: task.id }, orderBy: { createdAt: 'desc' }, take: 100 }),
  ])
  const ids = new Set<string>([task.createdById, setterOf(task), ...(task.assigneeId ? [task.assigneeId] : [])])
  comments.forEach((c) => ids.add(c.authorId))
  events.forEach((e) => {
    if (e.userId) ids.add(e.userId)
    try {
      const d = JSON.parse(e.details ?? '{}') as { to?: unknown; from?: unknown }
      for (const v of [d.to, d.from]) if (typeof v === 'string' && v.length > 20) ids.add(v)
    } catch {
      /* not JSON */
    }
  })
  const people = await loadPeople(Array.from(ids))
  const names = new Map(Array.from(people.entries()).map(([k, v]) => [k, displayName(v)]))
  const nameOf = (uid: string | null) => (uid ? displayName(people.get(uid)) : 'Someone')
  // Safeguarding: an under-18 viewer never gets a phone number or email in a comment or history line, and
  // never another team's task title in a "waiting on" line (their team lead's name instead).
  const minor = !gate.viewer.isAdmin && (await isMinorUser(gate.viewer.id))
  const waitingFor = minor ? await minorWaitingHistory(task, events) : null
  const safe = (text: string) => (minor ? stripContactText(text) : text)

  const detail: TaskDetail = {
    comments: comments.map((c) => ({
      id: c.id,
      authorName: c.authorId === gate.viewer.id ? 'You' : nameOf(c.authorId),
      mine: c.authorId === gate.viewer.id,
      body: safe(c.body),
      createdAt: c.createdAt.toISOString(),
    })),
    history: events.flatMap((e) => {
      const details = waitingFor?.get(e.id) ?? e.details
      const actor = e.userId === gate.viewer.id ? 'you' : nameOf(e.userId)
      const raw = historyLine(e.action, details, names, actor)
      const text = raw === null ? null : safe(raw)
      if (!text) return []
      // "No longer waiting: ... was done by <actor>" is about this task's owner, so no actor in front of it.
      const who = historyNamesActor(e.action, details) ? (e.userId === gate.viewer.id ? 'You' : nameOf(e.userId)) : null
      return [{ id: e.id, who, text, at: e.createdAt.toISOString() }]
    }),
    assigneeName: task.assigneeId ? nameOf(task.assigneeId) : 'Nobody',
    creatorName: nameOf(setterOf(task)),
  }
  return detail
}

/**
 * For an under-18 viewer: TASK_WAITING history rows rewritten so their note follows the same rule as the
 * task's own "waiting on" text (minorWaitingTexts). Map of audit row id to the replacement details JSON.
 */
async function minorWaitingHistory(
  task: { id: string; planTeamId: string | null },
  events: { id: string; action: string; details: string | null }[]
): Promise<Map<string, string>> {
  const rows: { id: string; planTeamId: string | null; waitingOn: string | null; waitingOnTaskId: string | null; waitingOnUserId: string | null }[] = []
  const parsed = new Map<string, Record<string, unknown>>()
  const releasedLines = new Map<string, string>()
  for (const e of events) {
    if (e.action !== 'TASK_WAITING') continue
    let d: Record<string, unknown> = {}
    try {
      d = e.details ? (JSON.parse(e.details) as Record<string, unknown>) : {}
    } catch {
      d = {}
    }
    // "No longer waiting: <task> is done" names the task only when it is on the under-18's own team.
    if (d.released) {
      // Another team's blocker: no title and no name of who did it.
      if (!task.planTeamId || d.blockerTeamId !== task.planTeamId) releasedLines.set(e.id, JSON.stringify({ ...d, blockerTitle: null, hideActor: true }))
      continue
    }
    if (!d.waiting) continue
    parsed.set(e.id, d)
    rows.push({
      id: e.id,
      planTeamId: task.planTeamId,
      waitingOn: typeof d.note === 'string' ? d.note : null,
      waitingOnTaskId: typeof d.waitingOnTaskId === 'string' ? d.waitingOnTaskId : null,
      waitingOnUserId: typeof d.waitingOnUserId === 'string' ? d.waitingOnUserId : null,
    })
  }
  const texts = await minorWaitingTexts(rows)
  const out = new Map<string, string>(releasedLines)
  for (const [eid, d] of Array.from(parsed.entries())) out.set(eid, JSON.stringify({ ...d, note: texts.get(eid) ?? null }))
  return out
}

const commentSchema = z.object({
  taskId: z.string(),
  body: z.string().trim().min(1, 'Write a comment first').max(2000, 'Keep the comment under 2,000 characters'),
})

/** A comment in the panel. The other side (assignee or the person who set it) gets a notice. */
export async function addTaskComment(input: unknown) {
  const gate = await requireTaskViewer()
  if (!gate.ok) return { error: gate.error }
  const parsed = commentSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  const found = await editableTask(gate.viewer, parsed.data.taskId)
  if (!found.ok) return { error: found.error }
  const { task } = found

  await prisma.$transaction([
    prisma.taskComment.create({ data: { taskId: task.id, authorId: gate.viewer.id, body: parsed.data.body } }),
    prisma.auditLog.create({
      data: { userId: gate.viewer.id, action: 'TASK_COMMENT', entityType: 'Task', entityId: task.id, details: JSON.stringify({ length: parsed.data.body.length }) },
    }),
  ])
  // The creator hears about it only while still linked (never after an admin moved it to someone they couldn't reach).
  await notifyComment(gate.viewer.id, task, commentRecipients(task, gate.viewer.id, found.links), parsed.data.body)
  revalidate()
  return { success: true }
}

// ============================================
// Changes
// ============================================

const optionalId = z.string().cuid().nullable().optional()
const dueSchema = z
  .string()
  .optional()
  .nullable()
  .refine((v) => !v || dueDateFromInput(v) !== null, 'Enter a valid due date')

const taskFields = {
  title: z.string().trim().min(1, 'Enter what the task is').max(200, 'Keep the task under 200 characters'),
  projectId: optionalId,
  programId: optionalId,
  dueDate: dueSchema,
  description: z.string().trim().max(5000, 'Keep the note under 5,000 characters').optional().nullable(),
}

async function checkProgram(programId: string | null | undefined) {
  if (!programId) return { ok: true as const, programId: null }
  const p = await prisma.coachProgram.findFirst({ where: { id: programId, parentProgramId: null }, select: { id: true } })
  return p ? { ok: true as const, programId: p.id } : { ok: false as const, error: 'That program is not available.' }
}

async function checkProject(where: Prisma.ProjectWhereInput, projectId: string | null | undefined) {
  if (!projectId) return { ok: true as const, projectId: null }
  const p = await prisma.project.findFirst({ where: { id: projectId, ...where }, select: { id: true } })
  return p ? { ok: true as const, projectId: p.id } : { ok: false as const, error: 'That project is not available.' }
}

/** Projects a viewer may put on a task: admins any open project, others what they log time to. */
function projectScope(viewer: Viewer): Prisma.ProjectWhereInput {
  return viewer.isAdmin ? { archivedAt: null } : projectsForUser(viewer.id, viewer.role)
}

const createSchema = z.object(taskFields)

/** Quick add and "Add a task": a task for yourself. It starts in To do. */
export async function createMyTask(input: unknown) {
  const gate = await requireTaskViewer()
  if (!gate.ok) return { error: gate.error }
  const { viewer } = gate

  const parsed = createSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  const d = parsed.data

  const project = await checkProject(projectScope(viewer), d.projectId)
  if (!project.ok) return { error: project.error }
  const program = await checkProgram(d.programId)
  if (!program.ok) return { error: program.error }

  const task = await prisma.$transaction(async (tx) => {
    const t = await tx.task.create({
      data: {
        title: d.title,
        description: d.description || null,
        projectId: project.projectId,
        programId: program.programId,
        dueDate: dueDateFromInput(d.dueDate),
        assigneeId: viewer.id,
        createdById: viewer.id,
        assignedById: viewer.id,
      },
      select: { id: true },
    })
    await tx.auditLog.create({
      data: { userId: viewer.id, action: 'TASK_CREATED', entityType: 'Task', entityId: t.id, details: JSON.stringify({ title: d.title }) },
    })
    return t
  })

  revalidate()
  return { success: true, id: task.id }
}

/** Loads a task the viewer may change (not archived), or an error. */
async function editableTask(viewer: Viewer, taskId: unknown) {
  const id = z.string().cuid().safeParse(taskId)
  if (!id.success) return { ok: false as const, error: NOT_FOUND }
  const task = await prisma.task.findUnique({ where: { id: id.data } })
  if (!task || task.archivedAt) return { ok: false as const, error: NOT_FOUND }
  // Is the person who set it still in the thread? Needed for edit rights, manage rights and comment notices.
  // Which of its creator and assigner are still in the thread: edit and manage rights, comment notices.
  const links = await linkedFor(task)
  const linked = links.has(viewer.id)
  const mayEdit = viewer.isAdmin || task.assigneeId === viewer.id || (isSetter(task, viewer.id) && linked)
  if (!mayEdit) return { ok: false as const, error: NOT_FOUND }
  // Pause (Release 3): a paused coach keeps their own private tasks; anything set by, for or with someone else waits.
  const others = task.assigneeId !== viewer.id || (task.createdById && task.createdById !== viewer.id) || (task.assignedById && task.assignedById !== viewer.id) || !!task.planTeamId
  if (others) { const paused = await refuseIfPaused(); if (paused) return { ok: false as const, error: paused } }
  return { ok: true as const, task, linked, links }
}

const statusSchema = z.object({ taskId: z.string(), group: z.string().refine(isTaskGroup, 'Pick To do, Doing or Done') })

/** To do / Doing / Done (the checkbox is Done; Undo puts it back). */
export async function setTaskStatus(input: unknown) {
  const gate = await requireTaskViewer()
  if (!gate.ok) return { error: gate.error }
  const parsed = statusSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }

  const found = await editableTask(gate.viewer, parsed.data.taskId)
  if (!found.ok) return { error: found.error }
  const { task } = found
  const change = statusChange(task.status, parsed.data.group as TaskGroup, new Date())
  if (!change) return { success: true }

  // Conditional on the status we read, so two quick taps can't both apply.
  // Done also releases every task waiting on this one, in the same transaction.
  const released = await prisma.$transaction(async (tx) => {
    const { count } = await tx.task.updateMany({ where: { id: task.id, status: task.status }, data: change })
    if (!count) return null
    await tx.auditLog.create({
      data: {
        userId: gate.viewer.id,
        action: 'TASK_STATUS',
        entityType: 'Task',
        entityId: task.id,
        details: JSON.stringify({ from: task.status, to: change.status }),
      },
    })
    return change.status === 'COMPLETED' ? await releaseWaitingOn(tx, [task.id], gate.viewer.id) : []
  })
  if (!released) return { error: 'This task was changed somewhere else. Reload the page and try again.' }

  // Event plans: tell whoever was waiting on this task that they can carry on. Never fails the save.
  if (released.length) {
    try {
      await notifyBlockerDone(released, gate.viewer.id)
    } catch (error) {
      console.error('Blocker-done notice failed:', error)
    }
  }

  revalidate()
  return { success: true }
}

const waitingSchema = z.object({
  taskId: z.string(),
  waiting: z.boolean(),
  note: z.string().trim().max(300, 'Keep the note under 300 characters').optional().nullable(),
})

/** The "Waiting on someone" switch and its note. */
export async function setTaskWaiting(input: unknown) {
  const gate = await requireTaskViewer()
  if (!gate.ok) return { error: gate.error }
  const parsed = waitingSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }

  const found = await editableTask(gate.viewer, parsed.data.taskId)
  if (!found.ok) return { error: found.error }
  const { task } = found
  // Under-18: if the note she sees was stripped or replaced, she can't change its text (turning the switch
  // on or off is fine) and sending back what she was shown keeps the original. Otherwise she edits it freely.
  let note = parsed.data.note
  if (parsed.data.waiting && !gate.viewer.isAdmin) {
    const safe = await minorSafeTexts([task], gate.viewer.id)
    if (safe) {
      const edit = minorTextEdit(task.waitingOn, safe.waitingOn(task), note)
      if (edit === 'refuse') return { error: MINOR_TEXT_LOCKED }
      if (edit === 'same') note = task.waitingOn
    }
  }
  const data = waitingChange(task, parsed.data.waiting, note, new Date())
  if (data.waitingOn === task.waitingOn && (data.waitingSince === null) === (task.waitingSince === null)) {
    return { success: true }
  }

  await prisma.$transaction([
    prisma.task.update({ where: { id: task.id }, data }),
    prisma.auditLog.create({
      data: {
        userId: gate.viewer.id,
        action: 'TASK_WAITING',
        entityType: 'Task',
        entityId: task.id,
        details: JSON.stringify({ waiting: parsed.data.waiting, note: data.waitingOn }),
      },
    }),
  ])
  revalidate()
  return { success: true }
}

const notesSchema = z.object({
  taskId: z.string(),
  description: z.string().trim().max(5000, 'Keep the note under 5,000 characters'),
})

/** The task's notes. */
export async function saveTaskNotes(input: unknown) {
  const gate = await requireTaskViewer()
  if (!gate.ok) return { error: gate.error }
  const parsed = notesSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }

  const found = await editableTask(gate.viewer, parsed.data.taskId)
  if (!found.ok) return { error: found.error }
  const description = parsed.data.description || null
  if (description === found.task.description) return { success: true }
  // Under-18: if she sees the notes with contacts removed, saving would overwrite the adult's original.
  if (!gate.viewer.isAdmin) {
    const safe = await minorSafeTexts([found.task], gate.viewer.id)
    if (safe) {
      const edit = minorTextEdit(found.task.description, safe.description(found.task), description)
      if (edit === 'refuse') return { error: MINOR_TEXT_LOCKED }
      if (edit === 'same') return { success: true }
    }
  }

  await prisma.$transaction([
    prisma.task.update({ where: { id: found.task.id }, data: { description } }),
    prisma.auditLog.create({
      data: { userId: gate.viewer.id, action: 'TASK_UPDATED', entityType: 'Task', entityId: found.task.id, details: JSON.stringify({ field: 'description' }) },
    }),
  ])
  revalidate()
  return { success: true }
}

const detailsSchema = z.object({
  taskId: z.string(),
  title: taskFields.title,
  projectId: optionalId,
  programId: optionalId,
  dueDate: dueSchema,
})

/** Title, project, program and due date: the person who set the task, or an admin. */
export async function updateTaskDetails(input: unknown) {
  const gate = await requireTaskViewer()
  if (!gate.ok) return { error: gate.error }
  const parsed = detailsSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  const found = await editableTask(gate.viewer, parsed.data.taskId)
  if (!found.ok) return { error: found.error }
  const { task } = found
  if (!canManageTask(task, gate.viewer, found.linked)) return { error: 'Only the person who set this task can change its details.' }

  const d = parsed.data
  // Keeping the current project is always allowed, even one the viewer can't pick.
  const project = d.projectId && d.projectId === task.projectId ? { ok: true as const, projectId: task.projectId } : await checkProject(projectScope(gate.viewer), d.projectId)
  if (!project.ok) return { error: project.error }
  const program = await checkProgram(d.programId)
  if (!program.ok) return { error: program.error }
  const dueDate = dueDateFromInput(d.dueDate)

  const changed: string[] = []
  if (d.title !== task.title) changed.push('title')
  if (project.projectId !== task.projectId) changed.push('project')
  if (program.programId !== task.programId) changed.push('program')
  const dueChanged = dueKey(dueDate) !== dueKey(task.dueDate)
  if (!changed.length && !dueChanged) return { success: true }

  await prisma.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: task.id },
      data: { title: d.title, projectId: project.projectId, programId: program.programId, dueDate },
    })
    if (changed.length) {
      await tx.auditLog.create({
        data: { userId: gate.viewer.id, action: 'TASK_UPDATED', entityType: 'Task', entityId: task.id, details: JSON.stringify({ fields: changed }) },
      })
    }
    if (dueChanged) {
      await tx.auditLog.create({
        data: { userId: gate.viewer.id, action: 'TASK_DUE', entityType: 'Task', entityId: task.id, details: JSON.stringify({ from: dueKey(task.dueDate), to: dueKey(dueDate) }) },
      })
    }
  })
  revalidate()
  return { success: true }
}

const reassignSchema = z.object({ taskId: z.string(), assigneeId: z.string().cuid('Pick who the task is for') })

/** Re-assign (after a confirm in the panel): the new person gets a notice. */
export async function reassignTask(input: unknown) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const gate = await requireTaskViewer()
  if (!gate.ok) return { error: gate.error }
  const parsed = reassignSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  const found = await editableTask(gate.viewer, parsed.data.taskId)
  if (!found.ok) return { error: found.error }
  const { task } = found
  if (!canManageTask(task, gate.viewer, found.linked)) return { error: 'Only the person who set this task can re-assign it.' }
  if (task.assigneeId === parsed.data.assigneeId) return { success: true }

  const check = await checkAssignee(gate.viewer, parsed.data.assigneeId)
  if (!check.ok) return { error: check.error }

  const ok = await prisma.$transaction(async (tx) => {
    const { count } = await tx.task.updateMany({
      where: { id: task.id, assigneeId: task.assigneeId, archivedAt: null },
      data: { assigneeId: check.person.id, assignedById: gate.viewer.id },
    })
    if (!count) return false
    await tx.auditLog.create({
      data: {
        userId: gate.viewer.id,
        action: 'TASK_REASSIGNED',
        entityType: 'Task',
        entityId: task.id,
        details: JSON.stringify({ from: task.assigneeId, to: check.person.id }),
      },
    })
    return true
  })
  if (!ok) return { error: 'This task was changed somewhere else. Reload the page and try again.' }

  await notifyAssigned(gate.viewer.id, check.person.id, [task])
  revalidate()
  return { success: true }
}

/** Delete = archive (after a confirm). Hidden from every list; nothing is removed. */
export async function archiveTask(input: unknown) {
  const gate = await requireTaskViewer()
  if (!gate.ok) return { error: gate.error }
  const parsed = z.object({ taskId: z.string() }).safeParse(input)
  if (!parsed.success) return { error: NOT_FOUND }
  const found = await editableTask(gate.viewer, parsed.data.taskId)
  if (!found.ok) return { error: found.error }
  if (!canManageTask(found.task, gate.viewer, found.linked)) return { error: 'Only the person who set this task can archive it.' }

  await prisma.$transaction([
    prisma.task.update({ where: { id: found.task.id }, data: { archivedAt: new Date() } }),
    prisma.auditLog.create({
      data: { userId: gate.viewer.id, action: 'TASK_ARCHIVED', entityType: 'Task', entityId: found.task.id, details: JSON.stringify({ title: found.task.title }) },
    }),
  ])
  revalidate()
  return { success: true }
}

// ============================================
// Assigning (admin: any coach or ambassador; coach: their own ambassadors)
// ============================================

function assigneeOption(u: { id: string; email: string; role: string; extraRoles: string[] } & Parameters<typeof personName>[0]): AssigneeOption {
  const all = [u.role, ...u.extraRoles]
  const roleLabel = all.includes('COACH') && all.includes('AMBASSADOR') ? 'Coach and ambassador' : all.includes('COACH') ? 'Coach' : all.includes('AMBASSADOR') ? 'Ambassador' : 'Admin'
  // The picker shows the email on its own line, so a login without a profile name is still recognisable.
  return { id: u.id, name: personName(u) || u.email, roleLabel, email: u.email }
}

const assignableWhere: Prisma.UserWhereInput = {
  status: 'ACTIVE',
  OR: [{ role: { in: [...ASSIGNABLE_ROLES] } }, { extraRoles: { hasSome: [...ASSIGNABLE_ROLES] } }],
}

/** The admin person picker: active people holding COACH or AMBASSADOR whose name or email matches. */
export async function searchAssignees(query: unknown) {
  const gate = await requireTaskViewer({ write: false, adminOnly: true })
  if (!gate.ok) return { error: gate.error, people: [] as AssigneeOption[] }

  const q = z.string().trim().max(100).catch('').parse(query)
  const words = q.split(/\s+/).filter(Boolean).slice(0, 3)
  const nameMatch = (w: string): Prisma.UserWhereInput => ({
    OR: [
      { email: { contains: w, mode: 'insensitive' } },
      { coachProfile: { OR: [{ firstName: { contains: w, mode: 'insensitive' } }, { lastName: { contains: w, mode: 'insensitive' } }] } },
      { ambassadorProfile: { OR: [{ firstName: { contains: w, mode: 'insensitive' } }, { lastName: { contains: w, mode: 'insensitive' } }] } },
    ],
  })
  const users = await prisma.user.findMany({
    where: { AND: [assignableWhere, ...words.map(nameMatch)] },
    select: PERSON_SELECT,
    take: 8,
    orderBy: { email: 'asc' },
  })
  return { people: users.map(assigneeOption) }
}

/** The preselected person for /admin/tasks?assign=<userId>, if they can be given tasks. */
export async function getAssignee(userId: string): Promise<AssigneeOption | null> {
  const gate = await requireTaskViewer({ write: false, adminOnly: true })
  if (!gate.ok || !z.string().cuid().safeParse(userId).success) return null
  const u = await prisma.user.findFirst({ where: { id: userId, ...assignableWhere }, select: PERSON_SELECT })
  return u ? assigneeOption(u) : null
}

const assignSchema = z.object({ ...taskFields, assigneeId: z.string().cuid('Pick who the task is for') })

/** "Assign and let them know": the person gets an in-app notice (and a push where turned on). */
export async function assignTask(input: unknown) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const gate = await requireTaskViewer()
  if (!gate.ok) return { error: gate.error }
  const { viewer } = gate
  if (!viewer.isAdmin && !viewer.coachProfileId) return { error: 'Unauthorized' }
  const parsed = assignSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  const d = parsed.data

  const check = await checkAssignee(viewer, d.assigneeId)
  if (!check.ok) return { error: check.error }
  const person = check.person
  const project = await checkProject({ isShared: true, archivedAt: null }, d.projectId)
  if (!project.ok) return { error: project.error }
  const program = await checkProgram(d.programId)
  if (!program.ok) return { error: program.error }

  const dueDate = dueDateFromInput(d.dueDate)
  const task = await prisma.$transaction(async (tx) => {
    const t = await tx.task.create({
      data: {
        title: d.title,
        description: d.description || null,
        projectId: project.projectId,
        programId: program.programId,
        dueDate,
        assigneeId: person.id,
        createdById: viewer.id,
        assignedById: viewer.id,
      },
      select: { id: true },
    })
    await tx.auditLog.create({
      data: {
        userId: viewer.id,
        action: 'TASK_ASSIGNED',
        entityType: 'Task',
        entityId: t.id,
        details: JSON.stringify({ to: person.id, title: d.title }),
      },
    })
    return t
  })

  await notifyAssigned(viewer.id, person.id, [{ id: task.id, title: d.title, dueDate }])
  revalidate()
  return { success: true, id: task.id }
}
