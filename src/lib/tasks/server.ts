// Tasks: server-only helpers shared by actions/tasks.ts, actions/admin-tasks.ts and actions/time.ts.
// NOT 'use server', so nothing here is a public endpoint.
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma, withPushTag } from '@/lib/prisma'
import { isFeatureEnabled } from '@/lib/actions/feature-config'
import {
  UPDATE_ACTIONS, assignNotice, canAssignTo, canEditTask, canManageTask, compareTasks, dueLabel, groupOf, isSetter,
  latestOf, myListWhere, setterOf, stillLinked, noticePathFor, pickTaskZone, roleWord, sourceLabel, startMovesToDoing, todayIn, unnamedLabel,
  type Assigner, type AssignTarget, type TaskOwnership, type TaskView, type TimerTask,
} from './core'

type Tx = Prisma.TransactionClient

export const PERSON_SELECT = {
  id: true,
  email: true,
  role: true,
  extraRoles: true,
  status: true,
  coachProfile: { select: { firstName: true, lastName: true } },
  ambassadorProfile: { select: { firstName: true, lastName: true, coachId: true } },
  associateProfile: { select: { firstName: true, lastName: true } },
} as const

type PersonRow = {
  email: string
  coachProfile: { firstName: string; lastName: string } | null
  ambassadorProfile: { firstName: string; lastName: string } | null
  associateProfile: { firstName: string; lastName: string } | null
}

/** First + last name from whichever profile the login has, or '' (never an email prefix). */
export function personName(u: PersonRow): string {
  for (const p of [u.coachProfile, u.ambassadorProfile, u.associateProfile]) {
    const full = p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : ''
    if (full) return full
  }
  return ''
}

export interface PersonInfo {
  /** First + last name, or '' when the login has no profile name. */
  name: string
  role: string
  extraRoles: string[]
}

/** How a person is named on screen: their name, "the Admin team" for an admin without one, never an email. */
export function displayName(p: PersonInfo | undefined): string {
  if (!p) return 'Someone removed'
  return p.name || unnamedLabel(p.role)
}

/** Names and roles for a set of user ids (missing ids = removed logins). */
export async function loadPeople(ids: (string | null | undefined)[]): Promise<Map<string, PersonInfo>> {
  const unique = Array.from(new Set(ids.filter((x): x is string => Boolean(x))))
  if (!unique.length) return new Map()
  const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: PERSON_SELECT })
  return new Map(users.map((u) => [u.id, { name: personName(u), role: u.role, extraRoles: u.extraRoles }]))
}

// ============================================
// Safeguarding: is the person who set a task still in its thread?
// ============================================

const LINK_SELECT = {
  id: true,
  role: true,
  extraRoles: true,
  status: true,
  coachProfile: { select: { id: true } },
  ambassadorProfile: { select: { coachId: true } },
} as const

type LinkRow = {
  id: string
  role: string
  extraRoles: string[]
  status: string
  coachProfile: { id: string } | null
  ambassadorProfile: { coachId: string | null } | null
}

/** The creator's powers from the roles they hold NOW (not the view they happen to be in). */
function asAssigner(u: LinkRow): Assigner {
  const roles = [u.role, ...u.extraRoles]
  return { id: u.id, isAdmin: roles.includes('ADMIN'), coachProfileId: roles.includes('COACH') ? u.coachProfile?.id ?? null : null }
}

function asTarget(u: LinkRow): AssignTarget {
  return { id: u.id, role: u.role, extraRoles: u.extraRoles, status: u.status, ambassadorCoachId: u.ambassadorProfile?.coachId ?? null }
}

type LinkTask = TaskOwnership & { id: string }

/**
 * Per task, the ids of its creator and assigner who are still in its thread ({@link stillLinked}),
 * read from the database now, so a re-assign or an ambassador's coach change applies straight away.
 */
export async function linkedPeople(tasks: LinkTask[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>()
  if (!tasks.length) return out
  const ids = Array.from(
    new Set(tasks.flatMap((t) => [t.createdById, t.assignedById, t.assigneeId]).filter((x): x is string => Boolean(x)))
  )
  const users = (await prisma.user.findMany({ where: { id: { in: ids } }, select: LINK_SELECT })) as LinkRow[]
  const byId = new Map(users.map((u) => [u.id, u]))
  for (const t of tasks) {
    const a = t.assigneeId ? byId.get(t.assigneeId) : undefined
    const assignee = a ? asTarget(a) : null
    const linked = new Set<string>()
    for (const pid of [t.createdById, t.assignedById]) {
      if (!pid || linked.has(pid)) continue
      const u = byId.get(pid)
      if (stillLinked(t, u ? asAssigner(u) : null, assignee)) linked.add(pid)
    }
    out.set(t.id, linked)
  }
  return out
}

/** The creator / assigner ids still linked to one task. */
export async function linkedFor(task: LinkTask): Promise<Set<string>> {
  return (await linkedPeople([task])).get(task.id) ?? new Set()
}

/** Ids of the tasks the viewer set (created or assigned) and is still linked to. */
export async function viewerLinkedIds(tasks: LinkTask[], viewerId: string): Promise<Set<string>> {
  const mine = tasks.filter((t) => isSetter(t, viewerId))
  const links = await linkedPeople(mine)
  return new Set(mine.filter((t) => links.get(t.id)?.has(viewerId)).map((t) => t.id))
}

/** canEditTask with the links worked out (skips the lookup when it can't matter). */
export async function mayEditTask(task: LinkTask, viewer: { id: string; isAdmin: boolean }): Promise<boolean> {
  if (viewer.isAdmin || task.assigneeId === viewer.id) return true
  if (!isSetter(task, viewer.id)) return false
  return canEditTask(task, viewer, (await linkedFor(task)).has(viewer.id))
}

/** Programs offered in the task forms: top-level programs, by name. */
export const PROGRAM_OPTIONS_QUERY = {
  where: { parentProgramId: null },
  select: { id: true, name: true },
  orderBy: { name: 'asc' },
} satisfies Prisma.CoachProgramFindManyArgs

export const TASK_INCLUDE = {
  project: { select: { name: true } },
  program: { select: { name: true } },
} as const

/** Lists never show archived tasks. */
export const NOT_ARCHIVED = { archivedAt: null } as const

// ============================================
// Who is asking
// ============================================

const PERSON_ROLES = ['ADMIN', 'COACH', 'AMBASSADOR'] as const

export interface Viewer extends Assigner {
  role: string
  /** An admin viewing as someone: can read, never change (D3). */
  readOnly: boolean
}

export type Gate = { ok: true; viewer: Viewer } | { ok: false; error: string }

/**
 * Admins (ADMIN view), and coaches and ambassadors with PROJECT_MANAGEMENT. `write` refuses
 * anyone viewing as someone else, for EVERY change.
 */
export async function requireTaskViewer({ write = true, adminOnly = false } = {}): Promise<Gate> {
  const session = await auth()
  if (!session) return { ok: false, error: 'Unauthorized' }
  const role = session.user.role
  const isAdmin = role === 'ADMIN'
  if (adminOnly && !isAdmin) return { ok: false, error: 'Unauthorized' }
  if (!(PERSON_ROLES as readonly string[]).includes(role)) return { ok: false, error: 'Unauthorized' }
  if (write && session.user.isImpersonating) {
    return { ok: false, error: 'Not available while viewing as another user' }
  }
  if (!isAdmin && !(await isFeatureEnabled('PROJECT_MANAGEMENT', role, session.user.id))) {
    return { ok: false, error: 'This feature is not enabled for your account' }
  }
  return {
    ok: true,
    viewer: {
      id: session.user.id,
      role,
      isAdmin,
      coachProfileId: role === 'COACH' ? session.user.coachId ?? null : null,
      readOnly: Boolean(session.user.isImpersonating),
    },
  }
}

/** The zone for "today": a stored discovery-host zone, else the browser's (cookie), else America/Chicago. */
export async function viewerZone(userId: string, browserZone: string | undefined) {
  const host = await prisma.discoveryHost.findUnique({ where: { userId }, select: { timezone: true } })
  return pickTaskZone(host?.timezone, browserZone)
}

export async function viewerToday(userId: string, browserZone: string | undefined) {
  return todayIn(await viewerZone(userId, browserZone))
}

/** Loads the person a task would go to and checks the A1 rules. */
export async function checkAssignee(assigner: Assigner, assigneeId: string) {
  const person = await prisma.user.findUnique({ where: { id: assigneeId }, select: PERSON_SELECT })
  if (!person) return { ok: false as const, error: 'Pick who the task is for.' }
  const target = {
    id: person.id,
    role: person.role,
    extraRoles: person.extraRoles,
    status: person.status,
    ambassadorCoachId: person.ambassadorProfile?.coachId ?? null,
  }
  if (!canAssignTo(assigner, target)) {
    return {
      ok: false as const,
      error: assigner.isAdmin
        ? 'Pick a coach or ambassador with an active account.'
        : assigner.coachProfileId
          ? 'You can give tasks only to your own ambassadors or yourself.'
          : 'You can add tasks only for yourself.',
    }
  }
  return { ok: true as const, person }
}

// ============================================
// Notices (in-app; the prisma middleware also pushes them)
// ============================================

/** "Admin Jane Doe", "Coach Casey Coach", "the Admin team": how a notice names who did something. */
export function fromLabel(p: PersonInfo | undefined): string {
  if (!p) return 'the team'
  if (!p.name) return unnamedLabel(p.role)
  return [roleWord(p.role), p.name].filter(Boolean).join(' ')
}

/**
 * Tells `assigneeId` about tasks given to them. One notice per call (several tasks are summed up).
 * Never to the person who did it, and never fails the change.
 */
export async function notifyAssigned(
  actorId: string,
  assigneeId: string,
  tasks: { id: string; title: string; dueDate: Date | null }[]
) {
  if (!tasks.length || assigneeId === actorId) return
  try {
    const people = await loadPeople([actorId, assigneeId])
    const assignee = people.get(assigneeId)
    if (!assignee) return
    const notice = assignNotice({
      titles: tasks.map((t) => t.title),
      from: fromLabel(people.get(actorId)),
      dueKey: tasks.length === 1 ? tasks[0].dueDate?.toISOString().slice(0, 10) ?? null : null,
    })
    const first = tasks[0].id
    await withPushTag(`task-${first}`, () =>
      prisma.adminNotification.create({
        data: {
          userId: assigneeId,
          type: 'TASK',
          title: notice.title,
          message: notice.message,
          entityType: 'Task',
          entityId: first,
          actionUrl: tasks.length === 1 ? noticePathFor(assignee, 'assignee', first) : noticePathFor(assignee, 'assignee', first).replace(/\?.*$/, ''),
        },
      })
    )
  } catch (error) {
    console.error('Task notice failed:', error)
  }
}

/** Tells each recipient that `actorId` commented on a task. */
export async function notifyComment(
  actorId: string,
  task: { id: string; title: string; assigneeId: string | null; createdById: string; assignedById?: string | null },
  recipients: string[],
  body: string
) {
  if (!recipients.length) return
  try {
    const people = await loadPeople([actorId, ...recipients])
    const from = fromLabel(people.get(actorId))
    const snippet = body.length > 140 ? `${body.slice(0, 137)}...` : body
    for (const id of recipients) {
      const p = people.get(id)
      if (!p) continue
      const relation = id === task.assigneeId ? 'assignee' : 'assigner'
      await withPushTag(`task-comment-${task.id}`, () =>
        prisma.adminNotification.create({
          data: {
            userId: id,
            type: 'TASK',
            title: `${from} commented on "${task.title.slice(0, 80)}"`,
            message: snippet,
            entityType: 'Task',
            entityId: task.id,
            actionUrl: noticePathFor(p, relation, task.id),
          },
        })
      )
    }
  } catch (error) {
    console.error('Task comment notice failed:', error)
  }
}

// ============================================
// Timer
// ============================================

/**
 * The task a timer is being started on (or switched to): it must be one the
 * person may change, and not archived. A To do task moves to Doing, with an
 * audit row. Returns null if the task isn't theirs.
 */
export async function claimTaskForTimer(tx: Tx, userId: string, taskId: string) {
  const task = await tx.task.findUnique({
    where: { id: taskId },
    select: { id: true, title: true, projectId: true, status: true, assigneeId: true, createdById: true, assignedById: true, archivedAt: true },
  })
  if (!task || task.archivedAt || !(await mayEditTask(task, { id: userId, isAdmin: false }))) return null
  if (startMovesToDoing(task.status)) {
    const { count } = await tx.task.updateMany({
      where: { id: task.id, status: 'TODO' },
      data: { status: 'IN_PROGRESS', completedAt: null },
    })
    if (count) {
      await tx.auditLog.create({
        data: {
          userId,
          action: 'TASK_STATUS',
          entityType: 'Task',
          entityId: task.id,
          details: JSON.stringify({ from: 'TODO', to: 'IN_PROGRESS', by: 'timer' }),
        },
      })
    }
  }
  return task
}

/** Open tasks for the Time page's "What are you working on?" suggestions. Empty if Tasks is off for them. */
export async function getOpenTasksForTimer(userId: string, role: string, today: string): Promise<TimerTask[]> {
  if (!(await isFeatureEnabled('PROJECT_MANAGEMENT', role, userId))) return []
  const rows = await prisma.task.findMany({
    where: { ...myListWhere(userId), ...NOT_ARCHIVED, status: { not: 'COMPLETED' } },
    include: TASK_INCLUDE,
    take: 100,
  })
  return rows
    .map((t) => ({
      id: t.id,
      title: t.title,
      projectId: t.projectId,
      projectName: t.project?.name ?? null,
      programName: t.program?.name ?? null,
      dueDate: t.dueDate?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      due: dueLabel(t.dueDate, today),
      waitingOn: t.waitingSince ? t.waitingOn || 'someone' : null,
    }))
    .sort(compareTasks)
}

/** Minutes of tracked time per task, everyone's, running timers up to now. */
export async function spentByTask(ids: string[]) {
  const spent = new Map<string, number>()
  if (!ids.length) return spent
  const now = Date.now()
  const rows = await prisma.timeEntry.findMany({
    where: { taskId: { in: ids } },
    select: { taskId: true, startTime: true, endTime: true },
  })
  for (const r of rows) {
    if (!r.taskId) continue
    const ms = (r.endTime?.getTime() ?? now) - r.startTime.getTime()
    spent.set(r.taskId, (spent.get(r.taskId) ?? 0) + Math.max(0, Math.round(ms / 60000)))
  }
  return spent
}

// ============================================
// Views
// ============================================

type TaskRow = Prisma.TaskGetPayload<{ include: typeof TASK_INCLUDE }>

function toView(
  t: TaskRow,
  viewer: Pick<Viewer, 'id' | 'isAdmin'>,
  spent: Map<string, number>,
  people: Map<string, PersonInfo>,
  linked: Set<string>
): TaskView {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    group: groupOf(t.status),
    projectId: t.projectId,
    projectName: t.project?.name ?? null,
    programId: t.programId,
    programName: t.program?.name ?? null,
    dueDate: t.dueDate?.toISOString() ?? null,
    waitingOn: t.waitingOn,
    waitingSince: t.waitingSince?.toISOString() ?? null,
    source: sourceLabel(t, viewer.id, people.get(setterOf(t)) ?? null),
    assigneeId: t.assigneeId,
    createdById: t.createdById,
    assignedById: t.assignedById,
    createdAt: t.createdAt.toISOString(),
    completedAt: t.completedAt?.toISOString() ?? null,
    spentMinutes: spent.get(t.id) ?? 0,
    canManage: canManageTask(t, viewer, linked.has(t.id)),
  }
}

/** Views for rows, with creators' names and time logged. */
export async function toViews(rows: TaskRow[], viewer: Pick<Viewer, 'id' | 'isAdmin'>) {
  const [spent, people, linked] = await Promise.all([
    spentByTask(rows.map((t) => t.id)),
    loadPeople(rows.map((t) => setterOf(t))),
    viewer.isAdmin ? Promise.resolve(new Set<string>()) : viewerLinkedIds(rows, viewer.id),
  ])
  return rows.map((t) => toView(t, viewer, spent, people, linked))
}

/** "Last update" per task: the latest status change, waiting change or comment. */
export async function lastUpdates(ids: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  if (!ids.length) return out
  const [audits, comments] = await Promise.all([
    prisma.auditLog.groupBy({
      by: ['entityId'],
      where: { entityType: 'Task', entityId: { in: ids }, action: { in: [...UPDATE_ACTIONS] } },
      _max: { createdAt: true },
    }),
    prisma.taskComment.groupBy({ by: ['taskId'], where: { taskId: { in: ids } }, _max: { createdAt: true } }),
  ])
  const a = new Map(audits.map((x) => [x.entityId, x._max.createdAt]))
  const c = new Map(comments.map((x) => [x.taskId, x._max.createdAt]))
  for (const id of ids) out.set(id, latestOf(a.get(id), c.get(id)))
  return out
}
