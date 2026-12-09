import { beforeEach, describe, expect, it, vi } from 'vitest'

// Server-side checks for tasks: who may assign to whom (A1), notices on every assign path,
// comments (A3), archive (D2) and view-as staying read-only (D3).

const { session, db } = vi.hoisted(() => {
  const db: Record<string, Record<string, ReturnType<typeof vi.fn>>> & { $transaction: ReturnType<typeof vi.fn> } = {
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    task: { count: vi.fn(),
      create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
    auditLog: { create: vi.fn(), groupBy: vi.fn(), findMany: vi.fn() },
    adminNotification: { create: vi.fn() },
    project: { findFirst: vi.fn(), findMany: vi.fn() },
    coachProgram: { findFirst: vi.fn(), findMany: vi.fn() },
    taskComment: { create: vi.fn(), groupBy: vi.fn(), findMany: vi.fn() },
    timeEntry: { findFirst: vi.fn(), findMany: vi.fn() },
    discoveryHost: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  } as never
  return { session: { user: {} as Record<string, unknown> }, db }
})

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => session) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db, withPushTag: (_tag: string, fn: () => Promise<unknown>) => fn() }))
vi.mock('@/lib/actions/feature-config', () => ({ isFeatureEnabled: vi.fn(async () => true) }))

import { addTaskComment, archiveTask, assignTask, createMyTask, getMyTasks, getOlderDoneTasks, getTaskDetail, getTaskView, reassignTask } from './tasks'
import { bulkUpdateTasks } from './admin-tasks'

const ID = {
  admin: 'cadmin0000000000000000001',
  coach: 'ccoach0000000000000000001',
  amb: 'cambas0000000000000000001',
  otherAmb: 'cambas0000000000000000002',
  minor: 'cminor0000000000000000001',
  task: 'ctaskx0000000000000000001',
  task2: 'ctaskx0000000000000000002',
}

/** `coachId`: an ambassador's coach profile, or a coach's own coach profile id. */
const person = (id: string, role: string, first: string, coachId: string | null = null, extra: Record<string, unknown> = {}) => ({
  id,
  email: `${first.toLowerCase()}@x.test`,
  role,
  extraRoles: [],
  status: 'ACTIVE',
  ...extra,
  coachProfile: role === 'COACH' ? { id: coachId, firstName: first, lastName: 'Coach' } : null,
  ambassadorProfile: role === 'AMBASSADOR' ? { firstName: first, lastName: 'Amb', coachId } : null,
  associateProfile: null,
})
const PEOPLE = [
  person(ID.admin, 'ADMIN', 'Jane'),
  person(ID.coach, 'COACH', 'Sharon', 'cp-mine'),
  person(ID.amb, 'AMBASSADOR', 'Avery', 'cp-mine'),
  person(ID.otherAmb, 'AMBASSADOR', 'Olly', 'cp-other'),
  person(ID.minor, 'AMBASSADOR', 'Mia', 'cp-mine'),
]

const asAdmin = (impersonating = false) => (session.user = { id: ID.admin, role: 'ADMIN', isImpersonating: impersonating })
const asCoach = () => (session.user = { id: ID.coach, role: 'COACH', coachId: 'cp-mine' })
const asAmb = () => (session.user = { id: ID.amb, role: 'AMBASSADOR', ambassadorId: 'a1' })
const asMinor = () => (session.user = { id: ID.minor, role: 'AMBASSADOR', ambassadorId: 'a2' })

const task = (over: Record<string, unknown> = {}) => ({
  id: ID.task,
  title: 'Call Sam',
  status: 'TODO',
  assigneeId: ID.amb,
  createdById: ID.coach,
  dueDate: null,
  archivedAt: null,
  waitingOn: null,
  waitingSince: null,
  description: null,
  projectId: null,
  programId: null,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  db.$transaction.mockImplementation(async (arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(db) : Promise.all(arg as unknown[])))
  db.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => PEOPLE.find((p) => p.id === where.id) ?? null)
  db.user.findMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] } } }) => PEOPLE.filter((p) => where.id?.in.includes(p.id)))
  db.task.create.mockResolvedValue({ id: ID.task })
  db.task.updateMany.mockResolvedValue({ count: 1 })
  db.discoveryHost.findUnique.mockResolvedValue(null)
  for (const f of [db.task.findMany, db.project.findMany, db.coachProgram.findMany, db.timeEntry.findMany, db.auditLog.groupBy, db.auditLog.findMany, db.taskComment.groupBy, db.taskComment.findMany]) f.mockResolvedValue([])
  db.task.count.mockResolvedValue(0)
  db.timeEntry.findFirst.mockResolvedValue(null)
})

const notified = () => db.adminNotification.create.mock.calls.map((c) => (c[0] as { data: { userId: string; type: string; title: string } }).data)

describe('assigning: who to whom (A1) and the notice', () => {
  it('admin assigns to any ambassador, who gets an in-app notice (an admin with no profile name is "the Admin team", never an email prefix)', async () => {
    asAdmin()
    expect(await assignTask({ assigneeId: ID.otherAmb, title: 'Call Sam' })).toEqual({ success: true, id: ID.task })
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.otherAmb, type: 'TASK', title: 'New task from the Admin team' })])
  })

  it('coach assigns to their own ambassador, who gets a notice', async () => {
    asCoach()
    expect(await assignTask({ assigneeId: ID.amb, title: 'Call Sam' })).toMatchObject({ success: true })
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.amb, type: 'TASK', title: 'New task from Coach Sharon Coach' })])
  })

  it("coach cannot assign to another coach's ambassador", async () => {
    asCoach()
    expect(await assignTask({ assigneeId: ID.otherAmb, title: 'Call Sam' })).toEqual({ error: 'You can give tasks only to your own ambassadors or yourself.' })
    expect(db.task.create).not.toHaveBeenCalled()
    expect(db.adminNotification.create).not.toHaveBeenCalled()
  })

  it('ambassadors cannot assign at all', async () => {
    asAmb()
    expect(await assignTask({ assigneeId: ID.otherAmb, title: 'Call Sam' })).toEqual({ error: 'Unauthorized' })
    expect(db.task.create).not.toHaveBeenCalled()
  })

  it('re-assigning sends the new person a notice', async () => {
    asAdmin()
    db.task.findUnique.mockResolvedValue(task())
    expect(await reassignTask({ taskId: ID.task, assigneeId: ID.otherAmb })).toEqual({ success: true })
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: 'TASK_REASSIGNED', entityId: ID.task })
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.otherAmb, type: 'TASK' })])
  })

  it('a coach re-assigns only to their own ambassadors', async () => {
    asCoach()
    db.task.findUnique.mockResolvedValue(task({ assigneeId: ID.coach }))
    expect(await reassignTask({ taskId: ID.task, assigneeId: ID.otherAmb })).toMatchObject({ error: expect.any(String) })
    expect(db.task.updateMany).not.toHaveBeenCalled()
  })

  it('the assignee cannot re-assign a task someone else set', async () => {
    asAmb()
    db.task.findUnique.mockResolvedValue(task())
    expect(await reassignTask({ taskId: ID.task, assigneeId: ID.coach })).toEqual({ error: 'Only the person who set this task can re-assign it.' })
  })

  it('bulk re-assign: one audit row per task and one notice to the new person', async () => {
    asAdmin()
    db.task.findMany.mockResolvedValue([task(), task({ id: ID.task2, title: 'Book the room' })])
    expect(await bulkUpdateTasks({ action: 'reassign', ids: [ID.task, ID.task2], assigneeId: ID.otherAmb })).toEqual({ success: true, changed: 2 })
    expect(db.auditLog.create).toHaveBeenCalledTimes(2)
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.otherAmb, type: 'TASK', title: '2 tasks from the Admin team' })])
  })

  it('bulk changes are admin only', async () => {
    asCoach()
    expect(await bulkUpdateTasks({ action: 'done', ids: [ID.task] })).toEqual({ error: 'Unauthorized' })
  })
})

describe('comments (A3)', () => {
  it('the assignee comments and the person who set it gets a notice', async () => {
    asAmb()
    db.task.findUnique.mockResolvedValue(task())
    expect(await addTaskComment({ taskId: ID.task, body: 'Done the first call' })).toEqual({ success: true })
    expect(db.taskComment.create).toHaveBeenCalledOnce()
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.coach, type: 'TASK' })])
  })

  it('the person who set it comments and the assignee gets a notice', async () => {
    asCoach()
    db.task.findUnique.mockResolvedValue(task())
    await addTaskComment({ taskId: ID.task, body: 'Any news?' })
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.amb })])
  })

  it('someone else cannot comment', async () => {
    session.user = { id: ID.otherAmb, role: 'AMBASSADOR' }
    db.task.findUnique.mockResolvedValue(task())
    expect(await addTaskComment({ taskId: ID.task, body: 'Hi' })).toMatchObject({ error: expect.any(String) })
    expect(db.taskComment.create).not.toHaveBeenCalled()
  })
})

describe('archive, never delete (D2)', () => {
  it('archiving sets archivedAt and writes the history; nothing is deleted', async () => {
    asCoach()
    db.task.findUnique.mockResolvedValue(task())
    expect(await archiveTask({ taskId: ID.task })).toEqual({ success: true })
    expect(db.task.update.mock.calls[0][0]).toMatchObject({ where: { id: ID.task }, data: { archivedAt: expect.any(Date) } })
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: 'TASK_ARCHIVED' })
    expect(db.task.delete).not.toHaveBeenCalled()
    expect(db.task.deleteMany).not.toHaveBeenCalled()
  })

  it('an archived task can no longer be changed', async () => {
    asCoach()
    db.task.findUnique.mockResolvedValue(task({ archivedAt: new Date() }))
    expect(await archiveTask({ taskId: ID.task })).toMatchObject({ error: expect.any(String) })
  })
})

describe('view-as is read-only (D3)', () => {
  it('refuses every change while an admin is viewing as someone', async () => {
    asAdmin(true)
    db.task.findUnique.mockResolvedValue(task())
    const refused = { error: 'Not available while viewing as another user' }
    expect(await assignTask({ assigneeId: ID.amb, title: 'x' })).toEqual(refused)
    expect(await reassignTask({ taskId: ID.task, assigneeId: ID.amb })).toEqual(refused)
    expect(await archiveTask({ taskId: ID.task })).toEqual(refused)
    expect(await addTaskComment({ taskId: ID.task, body: 'x' })).toEqual(refused)
    expect(await bulkUpdateTasks({ action: 'done', ids: [ID.task] })).toEqual(refused)
    expect(db.task.create).not.toHaveBeenCalled()
    expect(db.task.update).not.toHaveBeenCalled()
    expect(db.adminNotification.create).not.toHaveBeenCalled()
  })
})

describe('my list stays mine', () => {
  it('"Show older" keeps the owner filter (an extra OR must not replace it)', async () => {
    asAmb()
    db.task.findMany.mockResolvedValue([])
    await getOlderDoneTasks({ skip: 0 })
    const where = db.task.findMany.mock.calls[0][0].where
    expect(where.AND[0]).toEqual({ OR: [{ assigneeId: ID.amb }, { assigneeId: null, createdById: ID.amb }] })
    expect(where.AND).toContainEqual({ archivedAt: null })
  })
})

describe('safeguarding: the person who set a task leaves its thread once an admin moves it out of their reach', () => {
  const withInclude = (t: Record<string, unknown>) => ({ ...t, project: null, program: null, createdAt: new Date('2026-12-01'), completedAt: null })
  /** "Given by me" rows: only the given-by-me query (created by the viewer, for someone else) returns the task. */
  const givenReturns = (t: Record<string, unknown>) =>
    db.task.findMany.mockImplementation(async ({ where }: { where: unknown }) =>
      // The given-by-me query is the one that looks at assignedById.
      JSON.stringify(where).includes('assignedById') ? [withInclude(t)] : []
    )
  const givenIds = async () => {
    const r = await getMyTasks()
    if ('error' in r) throw new Error(String(r.error))
    return r.given.map((g) => g.id)
  }

  /** The creator can't open (incl. ?task= links), read, comment on, archive or list it, and hears nothing. */
  const expectShutOut = async (t: Record<string, unknown>) => {
    db.task.findUnique.mockResolvedValue(withInclude(t))
    givenReturns(t)
    expect(await getTaskView(ID.task)).toEqual({ error: expect.any(String) })
    expect(await getTaskDetail(ID.task)).toEqual({ error: expect.any(String) })
    expect(await addTaskComment({ taskId: ID.task, body: 'Hi there' })).toEqual({ error: expect.any(String) })
    expect(await archiveTask({ taskId: ID.task })).toEqual({ error: expect.any(String) })
    expect(await reassignTask({ taskId: ID.task, assigneeId: ID.amb })).toEqual({ error: expect.any(String) })
    expect(await givenIds()).toEqual([])
    expect(db.taskComment.create).not.toHaveBeenCalled()
    expect(db.task.update).not.toHaveBeenCalled()
    expect(db.task.updateMany).not.toHaveBeenCalled()
    expect(db.adminNotification.create).not.toHaveBeenCalled()
  }

  it("(a) an adult ambassador's own task re-assigned by an admin to a minor: the adult is shut out", async () => {
    asAmb()
    await expectShutOut(task({ createdById: ID.amb, assigneeId: ID.minor }))
  })

  it("(a) the minor's own comment notifies nobody (never the adult who first set it)", async () => {
    asMinor()
    db.task.findUnique.mockResolvedValue(task({ createdById: ID.amb, assigneeId: ID.minor }))
    expect(await addTaskComment({ taskId: ID.task, body: 'Done the reading' })).toEqual({ success: true })
    expect(db.taskComment.create).toHaveBeenCalledTimes(1)
    expect(notified().map((n) => n.userId)).not.toContain(ID.amb)
    expect(notified()).toEqual([])
  })

  it("(a) an admin's comment reaches the minor only, not the adult", async () => {
    asAdmin()
    db.task.findUnique.mockResolvedValue(task({ createdById: ID.amb, assigneeId: ID.minor }))
    expect(await addTaskComment({ taskId: ID.task, body: 'Checking in' })).toEqual({ success: true })
    expect(notified().map((n) => n.userId)).toEqual([ID.minor])
  })

  it("(b) a coach's task re-assigned by an admin to another coach's ambassador: the coach is shut out", async () => {
    asCoach()
    await expectShutOut(task({ createdById: ID.coach, assigneeId: ID.otherAmb }))
  })

  it("(b) the other coach's ambassador comments: the first coach gets no notice", async () => {
    session.user = { id: ID.otherAmb, role: 'AMBASSADOR', ambassadorId: 'a3' }
    db.task.findUnique.mockResolvedValue(task({ createdById: ID.coach, assigneeId: ID.otherAmb }))
    expect(await addTaskComment({ taskId: ID.task, body: 'On it' })).toEqual({ success: true })
    expect(notified()).toEqual([])
  })

  it("(c) the coach's own ambassador: the coach keeps every right and hears about comments", async () => {
    asCoach()
    const t = task({ createdById: ID.coach, assigneeId: ID.amb })
    db.task.findUnique.mockResolvedValue(withInclude(t))
    givenReturns(t)
    expect(await getTaskView(ID.task)).toMatchObject({ task: { id: ID.task, canManage: true } })
    expect(await getTaskDetail(ID.task)).not.toHaveProperty('error')
    expect(await givenIds()).toEqual([ID.task])
    expect(await addTaskComment({ taskId: ID.task, body: 'How is it going?' })).toEqual({ success: true })
    expect(notified().map((n) => n.userId)).toEqual([ID.amb])
    expect(await archiveTask({ taskId: ID.task })).toEqual({ success: true })

    // ...and the ambassador's reply reaches the coach.
    vi.clearAllMocks()
    db.$transaction.mockImplementation(async (arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(db) : Promise.all(arg as unknown[])))
    asAmb()
    db.task.findUnique.mockResolvedValue(t)
    expect(await addTaskComment({ taskId: ID.task, body: 'Nearly done' })).toEqual({ success: true })
    expect(notified().map((n) => n.userId)).toEqual([ID.coach])
  })

  it('a coach change applies straight away: once the ambassador moves to another coach, the old coach is out', async () => {
    const moved = PEOPLE.map((p) => (p.id === ID.amb ? person(ID.amb, 'AMBASSADOR', 'Avery', 'cp-other') : p))
    db.user.findMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] } } }) => moved.filter((p) => where.id?.in.includes(p.id)))
    db.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => moved.find((p) => p.id === where.id) ?? null)
    asCoach()
    await expectShutOut(task({ createdById: ID.coach, assigneeId: ID.amb }))
  })
})

describe('assignedById: who gave the task on (labels, comment notices)', () => {
  it('an admin re-assigns an ambassador\'s task to a minor: assignedById = the admin; the minor\'s comment reaches the admin, not the adult', async () => {
    asAdmin()
    db.task.findUnique.mockResolvedValue(task({ createdById: ID.amb, assigneeId: ID.amb, assignedById: ID.amb }))
    expect(await reassignTask({ taskId: ID.task, assigneeId: ID.minor })).toEqual({ success: true })
    expect(db.task.updateMany.mock.calls[0][0].data).toEqual({ assigneeId: ID.minor, assignedById: ID.admin })

    vi.clearAllMocks()
    db.$transaction.mockImplementation(async (arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(db) : Promise.all(arg as unknown[])))
    asMinor()
    db.task.findUnique.mockResolvedValue(task({ createdById: ID.amb, assigneeId: ID.minor, assignedById: ID.admin }))
    expect(await addTaskComment({ taskId: ID.task, body: 'I have a question' })).toEqual({ success: true })
    const to = notified().map((n) => n.userId)
    expect(to).toEqual([ID.admin])
    expect(to).not.toContain(ID.amb)
  })

  it("the minor's task panel says it came from the Admin team, not from the adult who first wrote it", async () => {
    asMinor()
    db.task.findUnique.mockResolvedValue({ ...task({ createdById: ID.amb, assigneeId: ID.minor, assignedById: ID.admin }), project: null, program: null, createdAt: new Date(), completedAt: null })
    expect(await getTaskView(ID.task)).toMatchObject({ task: { source: 'From the Admin team', creatorName: 'the Admin team' } })
  })

  it("the coach's own ambassador comments on a task the coach gave them: the coach is notified", async () => {
    asAmb()
    db.task.findUnique.mockResolvedValue(task({ createdById: ID.coach, assigneeId: ID.amb, assignedById: ID.coach }))
    expect(await addTaskComment({ taskId: ID.task, body: 'Finished the first half' })).toEqual({ success: true })
    expect(notified().map((n) => n.userId)).toEqual([ID.coach])
  })

  it('a coach who assigned an admin-made task stays in its thread while it is their ambassador', async () => {
    asAmb()
    db.task.findUnique.mockResolvedValue(task({ createdById: ID.admin, assigneeId: ID.amb, assignedById: ID.coach }))
    expect(await addTaskComment({ taskId: ID.task, body: 'Question for you both' })).toEqual({ success: true })
    expect(notified().map((n) => n.userId).sort()).toEqual([ID.admin, ID.coach].sort())
  })

  it('bulk re-assign sets assignedById to the admin on every task it moves', async () => {
    asAdmin()
    db.task.findMany.mockResolvedValue([task(), task({ id: ID.task2, title: 'Book the room' })])
    expect(await bulkUpdateTasks({ action: 'reassign', ids: [ID.task, ID.task2], assigneeId: ID.otherAmb })).toEqual({ success: true, changed: 2 })
    expect(db.task.update.mock.calls.map((c) => c[0].data)).toEqual([
      { assigneeId: ID.otherAmb, assignedById: ID.admin },
      { assigneeId: ID.otherAmb, assignedById: ID.admin },
    ])
  })

  it('assigning sets assignedById; adding your own task sets it to you', async () => {
    asCoach()
    await assignTask({ assigneeId: ID.amb, title: 'Call Sam' })
    expect(db.task.create.mock.calls[0][0].data).toMatchObject({ assigneeId: ID.amb, createdById: ID.coach, assignedById: ID.coach })
    asAmb()
    expect(await createMyTask({ title: 'Read chapter 2' })).toMatchObject({ success: true })
    expect(db.task.create.mock.calls[1][0].data).toMatchObject({ assigneeId: ID.amb, createdById: ID.amb, assignedById: ID.amb })
  })
})
