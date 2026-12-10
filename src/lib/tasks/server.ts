// Tasks: server-only helpers shared by actions/tasks.ts, actions/admin-tasks.ts and actions/time.ts.
// NOT 'use server', so nothing here is a public endpoint.
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma, withPushTag } from '@/lib/prisma'
import { isFeatureEnabled } from '@/lib/actions/feature-config'
import {
  UPDATE_ACTIONS, assignNotice, canAssignTo, canEditTask, canManageTask, compareTasks, dueLabel, groupOf, isSetter,
  latestOf, myListWhere, setterOf, stillLinked, noticePathFor, pickTaskZone, releaseFromBlocker, sourceLabel, startMovesToDoing, todayIn,
  unnamedLabel, waitingAfterDoneBlockers,
  type Assigner, type AssignTarget, type TaskOwnership, type TaskView, type TimerTask,
} from './core'
import { minorIdsAmong } from '@/lib/event-plans/safeguarding-server'
import { minorWaitingText, stripContactText } from '@/lib/event-plans/safeguarding'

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

/** How a person is named on screen: their name, "Admin team" for an admin without one, never an email. */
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
  planTeam: { select: { name: true } },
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

/**
 * Creates one in-app notice (the prisma middleware also pushes it). Safeguarding: when the recipient is under
 * 18, any phone number or email in the title and message is removed first (stripContactText), whatever the
 * notice is about. `minors` (the under-18s among the recipients) saves a lookup when the caller has it.
 */
export async function createTaskNotice(
  tag: string,
  data: { userId: string; title: string; message: string; entityType: string; entityId: string; actionUrl: string | null },
  minors?: Set<string>
) {
  const isMinor = minors ? minors.has(data.userId) : (await minorIdsAmong([data.userId])).has(data.userId)
  const safe = isMinor ? { ...data, title: stripContactText(data.title), message: stripContactText(data.message) } : data
  await withPushTag(tag, () => prisma.adminNotification.create({ data: { ...safe, type: 'TASK' } }))
}

/** "Jane Doe", "Admin team": how a notice names who did something (the name once, no role word). */
export function fromLabel(p: PersonInfo | undefined): string {
  if (!p) return 'the team'
  return p.name || unnamedLabel(p.role)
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
    await createTaskNotice(`task-${first}`, {
      userId: assigneeId,
      title: notice.title,
      message: notice.message,
      entityType: 'Task',
      entityId: first,
      actionUrl: tasks.length === 1 ? noticePathFor(assignee, 'assignee', first) : noticePathFor(assignee, 'assignee', first).replace(/\?.*$/, ''),
    })
  } catch (error) {
    console.error('Task notice failed:', error)
  }
}

/** A task that stopped waiting because the task it waited on is done (see releaseWaitingOn). */
export interface ReleasedTask {
  id: string
  title: string
  assigneeId: string | null
  planTeamId: string | null
  blocker: { id: string; title: string; planTeamId: string | null }
}

/**
 * Inside the transaction that moves `blockerIds` to Done: every open task waiting on one of them stops
 * waiting on it (releaseFromBlocker) and gets a history line "No longer waiting: "<task>" was done by <actor>" (historyLine).
 * Returns the released tasks, for notifyBlockerDone after the commit.
 */
export async function releaseWaitingOn(tx: Tx, blockerIds: string[], actorId: string): Promise<ReleasedTask[]> {
  if (!blockerIds.length) return []
  const blockers = await tx.task.findMany({ where: { id: { in: blockerIds } }, select: { id: true, title: true, planTeamId: true } })
  const blockerById = new Map(blockers.map((b) => [b.id, b]))
  const waiting = await tx.task.findMany({
    where: { waitingOnTaskId: { in: blockerIds }, archivedAt: null, status: { not: 'COMPLETED' } },
    select: { id: true, title: true, assigneeId: true, planTeamId: true, waitingOnTaskId: true, waitingOnUserId: true },
  })
  const released: ReleasedTask[] = []
  for (const w of waiting) {
    const blocker = w.waitingOnTaskId ? blockerById.get(w.waitingOnTaskId) : undefined
    if (!blocker || w.id === blocker.id) continue
    const { count } = await tx.task.updateMany({ where: { id: w.id, waitingOnTaskId: blocker.id }, data: releaseFromBlocker(w) })
    if (!count) continue
    await tx.auditLog.create({
      data: {
        userId: actorId,
        action: 'TASK_WAITING',
        entityType: 'Task',
        entityId: w.id,
        details: JSON.stringify({ waiting: false, released: true, blockerTaskId: blocker.id, blockerTitle: blocker.title, blockerTeamId: blocker.planTeamId }),
      },
    })
    released.push({ id: w.id, title: w.title, assigneeId: w.assigneeId, planTeamId: w.planTeamId, blocker })
  }
  return released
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
    const [people, minors] = await Promise.all([loadPeople([actorId, ...recipients]), minorIdsAmong(recipients)])
    const from = fromLabel(people.get(actorId))
    for (const id of recipients) {
      const p = people.get(id)
      if (!p) continue
      const relation = id === task.assigneeId ? 'assignee' : 'assigner'
      // Strip BEFORE cutting to 140, so a cut can't leave half a phone number behind for an under-18.
      const text = minors.has(id) ? stripContactText(body) : body
      await createTaskNotice(
        `task-comment-${task.id}`,
        {
          userId: id,
          title: `${from} commented on "${task.title.slice(0, 80)}"`,
          message: text.length > 140 ? `${text.slice(0, 137)}...` : text,
          entityType: 'Task',
          entityId: task.id,
          actionUrl: noticePathFor(p, relation, task.id),
        },
        minors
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
  const safe = await minorSafeTexts(rows, userId)
  return rows
    .map((t) => ({
      id: t.id,
      title: safe ? safe.title(t) : t.title,
      projectId: t.projectId,
      projectName: t.project?.name ?? null,
      programName: t.program?.name ?? null,
      dueDate: t.dueDate?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      due: dueLabel(t.dueDate, today),
      waitingOn: t.waitingSince ? (safe ? safe.waitingOn(t) : t.waitingOn) || 'someone' : null,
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
// Safeguarding: what an under-18 viewer may read of a task
// ============================================

/** Is this login an ambassador under 18 (read fresh each call)? */
export async function isMinorUser(userId: string): Promise<boolean> {
  return (await minorIdsAmong([userId])).has(userId)
}

type WaitingRow = {
  id: string
  planTeamId: string | null
  waitingOn: string | null
  waitingOnTaskId: string | null
  waitingOnUserId: string | null
}

/**
 * For an under-18 viewer, per task id, the "waiting on" text they may see (minorWaitingText): their team
 * lead's name when the task waits on another team's task or someone outside their team, otherwise the stored
 * text with contacts stripped.
 */
export async function minorWaitingTexts(rows: WaitingRow[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  const waiting = rows.filter((r) => r.waitingOn || r.waitingOnTaskId || r.waitingOnUserId)
  if (!waiting.length) return out
  const uniq = (xs: (string | null)[]) => Array.from(new Set(xs.filter((x): x is string => Boolean(x))))
  const blockerIds = uniq(waiting.map((r) => r.waitingOnTaskId))
  const teamIds = uniq(waiting.map((r) => r.planTeamId))
  const [blockers, teams] = await Promise.all([
    blockerIds.length
      ? prisma.task.findMany({ where: { id: { in: blockerIds } }, select: { id: true, planTeamId: true } })
      : Promise.resolve([] as { id: string; planTeamId: string | null }[]),
    teamIds.length
      ? prisma.planTeam.findMany({
          where: { id: { in: teamIds } },
          select: { id: true, leadId: true, members: { select: { userId: true } }, plan: { select: { safeguardingLeadId: true } } },
        })
      : Promise.resolve([]),
  ])
  const people = await loadPeople(teams.map((t) => t.leadId))
  const blockerTeam = new Map(blockers.map((b) => [b.id, b.planTeamId]))
  const teamById = new Map(teams.map((t) => [t.id, t]))
  for (const r of waiting) {
    const team = r.planTeamId ? teamById.get(r.planTeamId) : undefined
    const teamPeopleIds = team
      ? [team.leadId, ...team.members.map((m) => m.userId), ...(team.plan.safeguardingLeadId ? [team.plan.safeguardingLeadId] : [])]
      : []
    out.set(
      r.id,
      minorWaitingText({
        waitingOn: r.waitingOn,
        taskTeamId: r.planTeamId,
        blocker: r.waitingOnTaskId ? (blockerTeam.has(r.waitingOnTaskId) ? { teamId: blockerTeam.get(r.waitingOnTaskId) ?? null } : null) : undefined,
        waitingOnUserId: r.waitingOnUserId,
        teamPeopleIds,
        leadName: team ? people.get(team.leadId)?.name ?? null : null,
      })
    )
  }
  return out
}

type MinorSafe = {
  title: (t: { title: string }) => string
  description: (t: { description: string | null }) => string | null
  waitingOn: (t: { id: string; waitingOn: string | null }) => string | null
}

/**
 * Null for an adult viewer. For an under-18 viewer: the text of these tasks as they may see it (no phone
 * numbers or emails; "waiting on" per minorWaitingTexts). Every task loader that can reach an under-18 uses
 * this, so My tasks, the task panel and the timer all get the same rule.
 */
export async function minorSafeTexts(rows: WaitingRow[], viewerId: string): Promise<MinorSafe | null> {
  if (!(await isMinorUser(viewerId))) return null
  const waiting = await minorWaitingTexts(rows)
  return {
    title: (t) => stripContactText(t.title),
    description: (t) => (t.description ? stripContactText(t.description) : t.description),
    waitingOn: (t) => (waiting.has(t.id) ? waiting.get(t.id) ?? null : t.waitingOn ? stripContactText(t.waitingOn) : t.waitingOn),
  }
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
  linked: Set<string>,
  safe: MinorSafe | null
): TaskView {
  return {
    id: t.id,
    title: safe ? safe.title(t) : t.title,
    description: safe ? safe.description(t) : t.description,
    group: groupOf(t.status),
    projectId: t.projectId,
    projectName: t.project?.name ?? null,
    programId: t.programId,
    programName: t.program?.name ?? null,
    dueDate: t.dueDate?.toISOString() ?? null,
    waitingOn: safe ? safe.waitingOn(t) : t.waitingOn,
    waitingSince: t.waitingSince?.toISOString() ?? null,
    teamName: t.planTeam?.name ?? null,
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
export async function toViews(raw: TaskRow[], viewer: Pick<Viewer, 'id' | 'isAdmin'>) {
  // Safety net: a task still pointing at a blocker that is already done no longer reads as waiting.
  const blockerIds = Array.from(new Set(raw.map((t) => t.waitingOnTaskId).filter((x): x is string => Boolean(x))))
  const doneBlockers = blockerIds.length
    ? new Set((await prisma.task.findMany({ where: { id: { in: blockerIds }, status: 'COMPLETED' }, select: { id: true } })).map((b) => b.id))
    : new Set<string>()
  const rows = doneBlockers.size ? raw.map((t) => waitingAfterDoneBlockers(t, doneBlockers)) : raw
  const [spent, people, linked, safe] = await Promise.all([
    spentByTask(rows.map((t) => t.id)),
    loadPeople(rows.map((t) => setterOf(t))),
    viewer.isAdmin ? Promise.resolve(new Set<string>()) : viewerLinkedIds(rows, viewer.id),
    viewer.isAdmin ? Promise.resolve(null) : minorSafeTexts(rows, viewer.id),
  ])
  return rows.map((t) => toView(t, viewer, spent, people, linked, safe))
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
