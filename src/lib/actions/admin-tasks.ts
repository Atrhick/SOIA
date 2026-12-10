'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import {
  dueDateFromInput, dueFilterWhere, dueKey, dueLabel, isDueFilter, isTaskGroup, setterOf, tasksCsv,
  GROUP_LABELS, groupOf, type DueFilter, type Option, type TaskGroup, type TaskWithPerson,
} from '@/lib/tasks/core'
import {
  NOT_ARCHIVED, PROGRAM_OPTIONS_QUERY, TASK_INCLUDE, checkAssignee, displayName, lastUpdates, loadPeople, notifyAssigned, releaseWaitingOn,
  requireTaskViewer, spentByTask, toViews, viewerToday,
} from '@/lib/tasks/server'
import { notifyBlockerDone } from '@/lib/event-plans/notify'

// /admin/tasks: every task, filtered on the server (URL search params), with bulk changes and CSV.
// ADMIN view only; every change refuses an admin who is viewing as someone else.

function revalidate() {
  revalidatePath('/coach/tasks')
  revalidatePath('/ambassador/tasks')
  revalidatePath('/admin/tasks')
  revalidatePath('/admin/my-tasks')
}

/** OPEN (To do + Doing) is the default. */
export type AdminStatusFilter = TaskGroup | 'OPEN' | 'WAITING' | 'ALL'
export type AdminRoleFilter = 'COACH' | 'AMBASSADOR' | 'ADMIN'

export interface AdminTaskFilters {
  person?: string
  role?: string
  status?: string
  due?: string
  program?: string
  q?: string
}

export interface CleanFilters {
  person: string | null
  role: AdminRoleFilter | null
  status: AdminStatusFilter
  due: DueFilter | null
  program: string | null
  q: string
}

const cuid = z.string().cuid()

function clean(f: AdminTaskFilters): CleanFilters {
  const status = f.status === 'WAITING' || f.status === 'ALL' || f.status === 'OPEN' || isTaskGroup(f.status) ? (f.status as AdminStatusFilter) : 'OPEN'
  const role = f.role === 'COACH' || f.role === 'AMBASSADOR' || f.role === 'ADMIN' ? f.role : null
  return {
    person: f.person && cuid.safeParse(f.person).success ? f.person : null,
    role,
    status,
    due: isDueFilter(f.due) ? f.due : null,
    program: f.program && cuid.safeParse(f.program).success ? f.program : null,
    q: (f.q ?? '').trim().slice(0, 100),
  }
}

function statusWhere(filter: AdminStatusFilter): Prisma.TaskWhereInput {
  if (filter === 'OPEN') return { status: { not: 'COMPLETED' } }
  if (filter === 'TODO') return { status: 'TODO' }
  if (filter === 'DOING') return { status: { in: ['IN_PROGRESS', 'IN_REVIEW'] } }
  if (filter === 'DONE') return { status: 'COMPLETED' }
  if (filter === 'WAITING') return { waitingSince: { not: null }, status: { not: 'COMPLETED' } }
  return {}
}

/** Everything but the status, so the status menu can show counts for each. */
async function baseWhere(f: CleanFilters, today: string): Promise<Prisma.TaskWhereInput[]> {
  const and: Prisma.TaskWhereInput[] = [NOT_ARCHIVED]
  if (f.person) and.push({ assigneeId: f.person })
  if (f.role) {
    const users = await prisma.user.findMany({
      where: { OR: [{ role: f.role }, { extraRoles: { has: f.role } }] },
      select: { id: true },
      take: 10_000,
    })
    and.push({ assigneeId: { in: users.map((u) => u.id) } })
  }
  if (f.due) and.push(dueFilterWhere(f.due, today) as Prisma.TaskWhereInput)
  if (f.program) and.push({ programId: f.program })
  if (f.q) and.push({ title: { contains: f.q, mode: 'insensitive' } })
  return and
}

/**
 * Overdue first, then by due date (no date last); Done tasks after every open one when both show.
 * Due dates sort overdue first on their own, since overdue = the earliest dates.
 */
async function sortedTasks(base: Prisma.TaskWhereInput[], status: AdminStatusFilter, take: number) {
  const orderBy: Prisma.TaskOrderByWithRelationInput[] = [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }]
  if (status !== 'ALL') return prisma.task.findMany({ where: { AND: [...base, statusWhere(status)] }, include: TASK_INCLUDE, orderBy, take })
  const open = await prisma.task.findMany({ where: { AND: [...base, statusWhere('OPEN')] }, include: TASK_INCLUDE, orderBy, take })
  if (open.length >= take) return open
  const done = await prisma.task.findMany({
    where: { AND: [...base, statusWhere('DONE')] },
    include: TASK_INCLUDE,
    orderBy: [{ completedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    take: take - open.length,
  })
  return [...open, ...done]
}

export type AdminTaskRow = TaskWithPerson

export interface OverdueSummary {
  personId: string
  name: string
  overdue: number
}

export interface AdminTasks {
  readOnly: boolean
  viewerId: string
  today: string
  filters: CleanFilters
  rows: AdminTaskRow[]
  /** How many matched (rows holds at most ADMIN_PAGE). */
  total: number
  counts: Record<TaskGroup, number> & { OPEN: number; WAITING: number; ALL: number }
  overdue: OverdueSummary[]
  /** People who have tasks, for the person filter. */
  people: Option[]
  projects: Option[]
  programs: Option[]
}

const ADMIN_PAGE = 200

export async function getAdminTasks(filters: AdminTaskFilters & { timeZone?: string }) {
  const gate = await requireTaskViewer({ write: false, adminOnly: true })
  if (!gate.ok) return { error: gate.error }
  const f = clean(filters)
  const today = await viewerToday(gate.viewer.id, filters.timeZone)
  const base = await baseWhere(f, today)
  const where: Prisma.TaskWhereInput = { AND: [...base, statusWhere(f.status)] }
  const count = (s: AdminStatusFilter) => prisma.task.count({ where: { AND: [...base, statusWhere(s)] } })
  const overdueWhere = dueFilterWhere('overdue', today) as Prisma.TaskWhereInput

  const [rows, total, open, todo, doing, done, waiting, all, overdueGroups, assigneeIds, projects, programs] = await Promise.all([
    sortedTasks(base, f.status, ADMIN_PAGE),
    prisma.task.count({ where }),
    count('OPEN'),
    count('TODO'),
    count('DOING'),
    count('DONE'),
    count('WAITING'),
    count('ALL'),
    prisma.task.groupBy({
      by: ['assigneeId'],
      where: { ...NOT_ARCHIVED, ...overdueWhere, assigneeId: { not: null } },
      _count: { _all: true },
    }),
    prisma.task.findMany({ where: { ...NOT_ARCHIVED, assigneeId: { not: null } }, select: { assigneeId: true }, distinct: ['assigneeId'] }),
    prisma.project.findMany({ where: { isShared: true, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.coachProgram.findMany(PROGRAM_OPTIONS_QUERY),
  ])

  const people = await loadPeople([
    ...assigneeIds.map((a) => a.assigneeId),
    ...rows.flatMap((t) => [setterOf(t), t.assigneeId]),
  ])
  const nameOf = (id: string | null) => (id ? displayName(people.get(id)) : 'Nobody')

  const [views, updates] = await Promise.all([toViews(rows, gate.viewer), lastUpdates(rows.map((t) => t.id))])

  const data: AdminTasks = {
    readOnly: gate.viewer.readOnly,
    viewerId: gate.viewer.id,
    today,
    filters: f,
    rows: views.map((v) => ({
      ...v,
      assigneeName: nameOf(v.assigneeId),
      creatorName: nameOf(setterOf(v)),
      lastUpdate: updates.get(v.id) ?? null,
    })),
    total,
    counts: { OPEN: open, TODO: todo, DOING: doing, DONE: done, WAITING: waiting, ALL: all },
    overdue: overdueGroups
      .map((g) => ({ personId: g.assigneeId!, name: nameOf(g.assigneeId), overdue: g._count._all }))
      .sort((a, b) => b.overdue - a.overdue || a.name.localeCompare(b.name)),
    people: assigneeIds
      .map((a) => ({ id: a.assigneeId!, name: nameOf(a.assigneeId) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    projects,
    programs,
  }
  return data
}

// ============================================
// Bulk changes (M3): re-assign, change due date, mark done
// ============================================

const bulkSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reassign'), ids: z.array(z.string().cuid()).min(1).max(ADMIN_PAGE), assigneeId: z.string().cuid('Pick who the tasks are for') }),
  z.object({
    action: z.literal('due'),
    ids: z.array(z.string().cuid()).min(1).max(ADMIN_PAGE),
    dueDate: z.string().nullable().refine((v) => !v || dueDateFromInput(v) !== null, 'Enter a valid due date'),
  }),
  z.object({ action: z.literal('done'), ids: z.array(z.string().cuid()).min(1).max(ADMIN_PAGE) }),
])

/** One bulk change on the ticked tasks (each confirmed in a dialog first). Every task gets its own audit row. */
export async function bulkUpdateTasks(input: unknown) {
  const gate = await requireTaskViewer({ adminOnly: true })
  if (!gate.ok) return { error: gate.error }
  const parsed = bulkSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  const b = parsed.data
  const actor = gate.viewer.id
  const tasks = await prisma.task.findMany({ where: { id: { in: b.ids }, ...NOT_ARCHIVED } })
  if (!tasks.length) return { error: 'Those tasks are not available. Reload the page and try again.' }
  const now = new Date()

  if (b.action === 'reassign') {
    const check = await checkAssignee(gate.viewer, b.assigneeId)
    if (!check.ok) return { error: check.error }
    const moving = tasks.filter((t) => t.assigneeId !== check.person.id)
    await prisma.$transaction(async (tx) => {
      for (const t of moving) {
        await tx.task.update({ where: { id: t.id }, data: { assigneeId: check.person.id, assignedById: actor } })
        await tx.auditLog.create({
          data: { userId: actor, action: 'TASK_REASSIGNED', entityType: 'Task', entityId: t.id, details: JSON.stringify({ from: t.assigneeId, to: check.person.id, bulk: true }) },
        })
      }
    })
    await notifyAssigned(actor, check.person.id, moving)
    revalidate()
    return { success: true, changed: moving.length }
  }

  if (b.action === 'due') {
    const dueDate = dueDateFromInput(b.dueDate)
    const changing = tasks.filter((t) => dueKey(t.dueDate) !== dueKey(dueDate))
    await prisma.$transaction(async (tx) => {
      for (const t of changing) {
        await tx.task.update({ where: { id: t.id }, data: { dueDate } })
        await tx.auditLog.create({
          data: { userId: actor, action: 'TASK_DUE', entityType: 'Task', entityId: t.id, details: JSON.stringify({ from: dueKey(t.dueDate), to: dueKey(dueDate), bulk: true }) },
        })
      }
    })
    revalidate()
    return { success: true, changed: changing.length }
  }

  const finishing = tasks.filter((t) => t.status !== 'COMPLETED')
  const finished: string[] = []
  // Done also releases every task waiting on these, in the same transaction.
  const released = await prisma.$transaction(async (tx) => {
    for (const t of finishing) {
      const { count } = await tx.task.updateMany({ where: { id: t.id, status: t.status }, data: { status: 'COMPLETED', completedAt: now } })
      if (count) {
        finished.push(t.id)
        await tx.auditLog.create({
          data: { userId: actor, action: 'TASK_STATUS', entityType: 'Task', entityId: t.id, details: JSON.stringify({ from: t.status, to: 'COMPLETED', bulk: true }) },
        })
      }
    }
    return releaseWaitingOn(tx, finished, actor)
  })
  // Event plans: tell whoever was waiting on these tasks. Never fails the save.
  if (released.length) {
    try {
      await notifyBlockerDone(released, actor)
    } catch (error) {
      console.error('Blocker-done notice failed:', error)
    }
  }
  revalidate()
  return { success: true, changed: finishing.length }
}

// ============================================
// CSV export (M4): the filtered list, every match (up to 5,000)
// ============================================

const EXPORT_MAX = 5000

export async function exportAdminTasks(filters: AdminTaskFilters & { timeZone?: string }) {
  const gate = await requireTaskViewer({ write: false, adminOnly: true })
  if (!gate.ok) return { error: gate.error }
  const f = clean(filters)
  const today = await viewerToday(gate.viewer.id, filters.timeZone)
  const base = await baseWhere(f, today)
  const rows = await sortedTasks(base, f.status, EXPORT_MAX)
  const [people, spent] = await Promise.all([loadPeople(rows.flatMap((t) => [t.assigneeId, setterOf(t)])), spentByTask(rows.map((t) => t.id))])
  const name = (id: string | null) => (id ? displayName(people.get(id)) : 'Nobody')
  const header = ['Task', 'For', 'Set by', 'Status', 'Due', 'Overdue', 'Waiting on', 'Project', 'Program', 'Time logged (hours)', 'Created', 'Finished']
  const body = rows.map((t) => {
    const group = groupOf(t.status)
    const due = dueLabel(t.dueDate, today, group === 'DONE')
    return [
      t.title,
      name(t.assigneeId),
      name(setterOf(t)),
      GROUP_LABELS[group],
      dueKey(t.dueDate) ?? '',
      due.kind === 'overdue' ? 'yes' : 'no',
      t.waitingSince && group !== 'DONE' ? t.waitingOn || 'someone' : '',
      t.project?.name ?? '',
      t.program?.name ?? '',
      ((spent.get(t.id) ?? 0) / 60).toFixed(2),
      t.createdAt.toISOString().slice(0, 10),
      t.completedAt?.toISOString().slice(0, 10) ?? '',
    ]
  })
  // csvCell (shared with the leaderboard export): formulas defused, UTF-8 BOM, CRLF.
  return { csv: tasksCsv([header, ...body]), count: body.length, capped: rows.length === EXPORT_MAX, today }
}
