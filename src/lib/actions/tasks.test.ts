import { beforeEach, describe, expect, it, vi } from 'vitest'
// Pause (Release 3) is tested in pause-policy.test.ts and collaboration-minor.test.ts; nobody here is paused.
const pause = vi.hoisted(() => ({ line: null as string | null }))
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => pause.line, pausedRefusalFor: async () => pause.line }))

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
    ambassador: { findMany: vi.fn() },
    planTeam: { findMany: vi.fn() },
    $transaction: vi.fn(),
  } as never
  return { session: { user: {} as Record<string, unknown> }, db }
})

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => session) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db, withPushTag: (_tag: string, fn: () => Promise<unknown>) => fn() }))
vi.mock('@/lib/actions/feature-config', () => ({ isFeatureEnabled: vi.fn(async () => true) }))

import { addTaskComment, archiveTask, assignTask, createMyTask, getMyTasks, getOlderDoneTasks, getTaskDetail, getTaskView, reassignTask, saveTaskNotes, setTaskStatus, setTaskWaiting } from './tasks'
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
  pause.line = null
  db.$transaction.mockImplementation(async (arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(db) : Promise.all(arg as unknown[])))
  db.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => PEOPLE.find((p) => p.id === where.id) ?? null)
  db.user.findMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] } } }) => PEOPLE.filter((p) => where.id?.in.includes(p.id)))
  db.task.create.mockResolvedValue({ id: ID.task })
  db.task.updateMany.mockResolvedValue({ count: 1 })
  db.discoveryHost.findUnique.mockResolvedValue(null)
  for (const f of [db.task.findMany, db.project.findMany, db.coachProgram.findMany, db.timeEntry.findMany, db.auditLog.groupBy, db.auditLog.findMany, db.taskComment.groupBy, db.taskComment.findMany]) f.mockResolvedValue([])
  db.task.count.mockResolvedValue(0)
  db.timeEntry.findFirst.mockResolvedValue(null)
  // Mia (ID.minor) is under 18; nobody else is.
  db.ambassador.findMany.mockImplementation(async ({ where }: { where: { userId: { in: string[] } } }) =>
    where.userId.in.includes(ID.minor)
      ? [{ userId: ID.minor, dateOfBirth: new Date(Date.now() - 14 * 365 * 86_400_000), parentUserId: null, parentFirstName: null, parentLastName: null, parentEmail: null, parentPhone: null }]
      : []
  )
  db.planTeam.findMany.mockResolvedValue([])
})

const notified = () => db.adminNotification.create.mock.calls.map((c) => (c[0] as { data: { userId: string; type: string; title: string } }).data)

describe('assigning: who to whom (A1) and the notice', () => {
  it('admin assigns to any ambassador, who gets an in-app notice (an admin with no profile name is "Admin team", never an email prefix)', async () => {
    asAdmin()
    expect(await assignTask({ assigneeId: ID.otherAmb, title: 'Call Sam' })).toEqual({ success: true, id: ID.task })
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.otherAmb, type: 'TASK', title: 'New task from Admin team' })])
  })

  it('coach assigns to their own ambassador, who gets a notice', async () => {
    asCoach()
    expect(await assignTask({ assigneeId: ID.amb, title: 'Call Sam' })).toMatchObject({ success: true })
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.amb, type: 'TASK', title: 'New task from Sharon Coach' })])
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
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.otherAmb, type: 'TASK', title: '2 tasks from Admin team' })])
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
    expect(await getTaskView(ID.task)).toMatchObject({ task: { source: 'From Admin team', creatorName: 'Admin team' } })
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

describe('safeguarding: an under-18 never gets adults\' phone numbers or emails through tasks (QA 2026-12-10)', () => {
  const CONTACT = 'Desert Sky desk, 702-555-0142 or bookings@desertsky.example'
  const row = (over: Record<string, unknown> = {}) => ({
    ...task({ assigneeId: ID.minor, createdById: ID.admin, assignedById: ID.admin }),
    planTeamId: null,
    waitingOnTaskId: null,
    waitingOnUserId: null,
    project: null,
    program: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    completedAt: null,
    ...over,
  })

  it('My tasks: the waiting note, notes and title reach the minor with contacts removed', async () => {
    asMinor()
    db.task.findMany.mockImplementation(async (args: { where?: { status?: unknown } }) =>
      args.where && 'status' in args.where ? [row({ title: 'Ring 702-555-0199', description: `Ask ${CONTACT}`, waitingOn: CONTACT, waitingSince: new Date() })] : []
    )
    const r = (await getMyTasks()) as { tasks: { title: string; description: string; waitingOn: string }[] }
    const text = JSON.stringify(r.tasks)
    expect(text).not.toMatch(/702-555|desertsky/)
    expect(r.tasks[0].waitingOn).toContain('(contact removed)')
  })

  it('My tasks: an adult still sees the waiting note as written', async () => {
    asAmb()
    db.task.findMany.mockImplementation(async (args: { where?: { status?: unknown } }) =>
      args.where && 'status' in args.where ? [row({ assigneeId: ID.amb, waitingOn: CONTACT, waitingSince: new Date() })] : []
    )
    const r = (await getMyTasks()) as { tasks: { waitingOn: string }[] }
    expect(r.tasks[0].waitingOn).toBe(CONTACT)
  })

  it("My tasks: a minor's task waiting on another team's task shows her team lead's name, not that task's title", async () => {
    asMinor()
    db.task.findMany.mockImplementation(async (args: { where?: { status?: unknown; id?: unknown } }) => {
      // The blocker is still open: the "is it done?" check finds nothing.
      if (args.where && 'id' in args.where) return args.where.status === 'COMPLETED' ? [] : [{ id: ID.task2, planTeamId: 'team-budget' }]
      return args.where && 'status' in args.where
        ? [row({ planTeamId: 'team-mkt', waitingOnTaskId: ID.task2, waitingOn: 'Get the insurance quote', waitingSince: new Date() })]
        : []
    })
    db.planTeam.findMany.mockResolvedValue([{ id: 'team-mkt', leadId: ID.coach, members: [{ userId: ID.minor }], plan: { safeguardingLeadId: ID.admin } }])
    const r = (await getMyTasks()) as { tasks: { waitingOn: string }[] }
    expect(r.tasks[0].waitingOn).toBe('Sharon Coach')
    expect(JSON.stringify(r)).not.toContain('insurance')
  })

  it("the task panel: comment bodies reach the minor stripped; the adult sees them whole", async () => {
    db.task.findUnique.mockResolvedValue(row())
    db.taskComment.findMany.mockResolvedValue([{ id: 'c1', authorId: ID.admin, body: 'reach me on 702-555-0199 or qa-adult@example.org', createdAt: new Date() }])
    asMinor()
    const minor = (await getTaskDetail(ID.task)) as { comments: { body: string }[] }
    expect(minor.comments[0].body).not.toMatch(/702-555|qa-adult/)
    asAdmin()
    const admin = (await getTaskDetail(ID.task)) as { comments: { body: string }[] }
    expect(admin.comments[0].body).toContain('702-555-0199')
  })

  it('the task panel history: a waiting note naming a contact is stripped for the minor', async () => {
    db.task.findUnique.mockResolvedValue(row())
    db.auditLog.findMany.mockResolvedValue([
      { id: 'h1', userId: ID.admin, action: 'TASK_WAITING', details: JSON.stringify({ waiting: true, note: CONTACT }), createdAt: new Date() },
    ])
    asMinor()
    const r = (await getTaskDetail(ID.task)) as { history: { text: string }[] }
    expect(r.history[0].text).toMatch(/^Marked it waiting on/)
    expect(r.history[0].text).not.toMatch(/702-555|desertsky/)
  })

  it("a comment notice to the minor (in-app and push) has the contact removed; the adult's notice keeps it", async () => {
    asAdmin()
    db.task.findUnique.mockResolvedValue(task({ assigneeId: ID.minor, createdById: ID.admin, assignedById: ID.admin }))
    expect(await addTaskComment({ taskId: ID.task, body: 'reach me on 702-555-0199 or qa-adult@example.org' })).toEqual({ success: true })
    const n = db.adminNotification.create.mock.calls.map((c) => (c[0] as { data: { userId: string; message: string } }).data)
    expect(n).toHaveLength(1)
    expect(n[0].userId).toBe(ID.minor)
    expect(n[0].message).not.toMatch(/702-555|qa-adult/)

    vi.clearAllMocks()
    db.$transaction.mockImplementation(async (arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(db) : Promise.all(arg as unknown[])))
    asMinor()
    db.task.findUnique.mockResolvedValue(task({ assigneeId: ID.minor, createdById: ID.admin, assignedById: ID.admin }))
    await addTaskComment({ taskId: ID.task, body: 'my mum is on 702-555-0100' })
    const toAdmin = db.adminNotification.create.mock.calls.map((c) => (c[0] as { data: { userId: string; message: string } }).data)
    expect(toAdmin[0]).toMatchObject({ userId: ID.admin, message: 'my mum is on 702-555-0100' })
  })

  it("blocker done: the minor whose task waited on another team's task never hears that task's title", async () => {
    asAdmin()
    db.task.findUnique.mockResolvedValue({ ...task({ id: ID.task, title: 'Get the insurance quote', assigneeId: ID.amb, createdById: ID.admin }), planTeamId: 'team-budget' })
    db.task.findMany.mockImplementation(async (args: { where?: Record<string, unknown> }) =>
      args.where && 'waitingOnTaskId' in args.where
        ? [{ id: ID.task2, title: 'Make the poster', assigneeId: ID.minor, planTeamId: 'team-mkt', waitingOnTaskId: ID.task, waitingOnUserId: null }]
        : [{ id: ID.task, title: 'Get the insurance quote', planTeamId: 'team-budget' }]
    )
    expect(await setTaskStatus({ taskId: ID.task, group: 'DONE' })).toEqual({ success: true })
    const n = notified() as unknown as { userId: string; message: string }[]
    expect(n).toEqual([expect.objectContaining({ userId: ID.minor })])
    expect(n[0].message).not.toContain('insurance')
    expect(n[0].message).toContain('Make the poster')
  })
})

describe('an under-18 cannot overwrite notes or the waiting note she sees stripped', () => {
  const NOTE = 'Ring Dana on 702-555-0134 for the vans'
  const mine = (over: Record<string, unknown> = {}) => task({ assigneeId: ID.minor, createdById: ID.admin, assignedById: ID.admin, planTeamId: null, waitingOnTaskId: null, waitingOnUserId: null, ...over })

  it('My tasks tells the panel the viewer is under 18 (adults: false)', async () => {
    asMinor()
    expect(((await getMyTasks()) as { viewerIsMinor: boolean }).viewerIsMinor).toBe(true)
    asAmb()
    expect(((await getMyTasks()) as { viewerIsMinor: boolean }).viewerIsMinor).toBe(false)
  })

  it('notes: saving the stripped text back keeps the original; other text is refused', async () => {
    asMinor()
    db.task.findUnique.mockResolvedValue(mine({ description: NOTE }))
    expect(await saveTaskNotes({ taskId: ID.task, description: 'Ring Dana on (contact removed) for the vans' })).toEqual({ success: true })
    expect(await saveTaskNotes({ taskId: ID.task, description: 'Ring Dana for the vans' })).toEqual({ error: expect.stringContaining('Only an adult') })
    expect(await saveTaskNotes({ taskId: ID.task, description: '' })).toEqual({ error: expect.stringContaining('Only an adult') })
    expect(db.task.update).not.toHaveBeenCalled()
  })

  it('waiting note: the stripped text keeps the original; changed text is refused; the switch still works', async () => {
    asMinor()
    db.task.findUnique.mockResolvedValue(mine({ waitingOn: NOTE, waitingSince: new Date() }))
    // Same text back: nothing to save.
    expect(await setTaskWaiting({ taskId: ID.task, waiting: true, note: 'Ring Dana on (contact removed) for the vans' })).toEqual({ success: true })
    expect(db.task.update).not.toHaveBeenCalled()
    expect(await setTaskWaiting({ taskId: ID.task, waiting: true, note: 'nobody' })).toEqual({ error: expect.stringContaining('Only an adult') })
    expect(db.task.update).not.toHaveBeenCalled()
    // Turning it off is allowed.
    expect(await setTaskWaiting({ taskId: ID.task, waiting: false, note: 'Ring Dana on (contact removed) for the vans' })).toEqual({ success: true })
    expect(db.task.update.mock.calls[0][0].data).toEqual({ waitingOn: null, waitingSince: null })
  })

  it('nothing stripped: her new notes and waiting text are saved as typed', async () => {
    asMinor()
    db.task.findUnique.mockResolvedValue(mine({ description: 'Bring the banner', waitingOn: 'Lee to send the logo', waitingSince: new Date() }))
    expect(await saveTaskNotes({ taskId: ID.task, description: 'Bring the banner and tape' })).toEqual({ success: true })
    expect(db.task.update.mock.calls[0][0].data).toEqual({ description: 'Bring the banner and tape' })
    expect(await setTaskWaiting({ taskId: ID.task, waiting: true, note: 'Lee, logo by Friday' })).toEqual({ success: true })
    expect(db.task.update.mock.calls[1][0].data).toMatchObject({ waitingOn: 'Lee, logo by Friday' })
  })

  it('My tasks sends per-field locks (never the original): stripped notes locked, plain waiting text not', async () => {
    asMinor()
    db.task.findMany.mockImplementation(async (args: { where?: { status?: unknown } }) =>
      args.where && 'status' in args.where
        ? [{ ...mine({ description: NOTE, waitingOn: 'Lee to send the logo', waitingSince: new Date() }), project: null, program: null, createdAt: new Date(), updatedAt: new Date(), completedAt: null }]
        : []
    )
    const r = (await getMyTasks()) as { tasks: { notesLocked: boolean; waitingLocked: boolean }[] }
    expect(r.tasks[0]).toMatchObject({ notesLocked: true, waitingLocked: false })
    expect(JSON.stringify(r)).not.toContain('702-555')
  })

  it('turning waiting on from off with no text works for her', async () => {
    asMinor()
    db.task.findUnique.mockResolvedValue(mine())
    expect(await setTaskWaiting({ taskId: ID.task, waiting: true, note: '' })).toEqual({ success: true })
    expect(db.task.update.mock.calls[0][0].data).toMatchObject({ waitingOn: '', waitingSince: expect.any(Date) })
  })

  it('an adult assignee still edits notes and the waiting note freely', async () => {
    asAmb()
    db.task.findUnique.mockResolvedValue(task({ description: NOTE, waitingOn: NOTE, waitingSince: new Date() }))
    expect(await saveTaskNotes({ taskId: ID.task, description: 'New notes' })).toEqual({ success: true })
    expect(db.task.update.mock.calls[0][0].data).toEqual({ description: 'New notes' })
    expect(await setTaskWaiting({ taskId: ID.task, waiting: true, note: 'Head Office' })).toEqual({ success: true })
    expect(db.task.update.mock.calls[1][0].data).toMatchObject({ waitingOn: 'Head Office' })
  })
})

describe('A1: a done blocker releases the tasks waiting on it, in the same transaction', () => {
  const waiterRows = [
    { id: ID.task2, title: 'Make the poster', assigneeId: ID.amb, planTeamId: 'team-mkt', waitingOnTaskId: ID.task, waitingOnUserId: null },
  ]
  const mockTasks = () =>
    db.task.findMany.mockImplementation(async (args: { where?: Record<string, unknown> }) =>
      args.where && 'waitingOnTaskId' in args.where ? waiterRows : [{ id: ID.task, title: 'Book the hall', planTeamId: 'team-mkt' }]
    )
  const releaseUpdate = () =>
    db.task.updateMany.mock.calls.map((c) => c[0] as { where: Record<string, unknown>; data: Record<string, unknown> }).find((c) => c.where.id === ID.task2)
  const releaseAudit = () =>
    db.auditLog.create.mock.calls.map((c) => (c[0] as { data: { entityId: string; action: string; details: string } }).data).find((d) => d.entityId === ID.task2)

  it('setTaskStatus to Done clears the waiting fields and writes a history line', async () => {
    asAdmin()
    db.task.findUnique.mockResolvedValue({ ...task({ title: 'Book the hall', assigneeId: ID.admin, createdById: ID.admin }), planTeamId: 'team-mkt' })
    mockTasks()
    expect(await setTaskStatus({ taskId: ID.task, group: 'DONE' })).toEqual({ success: true })
    expect(releaseUpdate()).toEqual({ where: { id: ID.task2, waitingOnTaskId: ID.task }, data: { waitingOnTaskId: null, waitingOn: null, waitingSince: null } })
    const audit = releaseAudit()
    expect(audit?.action).toBe('TASK_WAITING')
    expect(JSON.parse(audit?.details ?? '{}')).toMatchObject({ waiting: false, released: true, blockerTitle: 'Book the hall' })
    expect(notified()).toEqual([expect.objectContaining({ userId: ID.amb, title: 'You can carry on' })])
  })

  it('moving a task back to To do releases nothing', async () => {
    asAdmin()
    db.task.findUnique.mockResolvedValue({ ...task({ status: 'COMPLETED', assigneeId: ID.admin, createdById: ID.admin }), planTeamId: 'team-mkt' })
    mockTasks()
    expect(await setTaskStatus({ taskId: ID.task, group: 'TODO' })).toEqual({ success: true })
    expect(releaseUpdate()).toBeUndefined()
  })

  it('admin bulk Done releases the waiting tasks too', async () => {
    asAdmin()
    db.task.findMany.mockImplementation(async (args: { where?: Record<string, unknown> }) => {
      if (args.where && 'waitingOnTaskId' in args.where) return waiterRows
      return [{ ...task({ title: 'Book the hall', assigneeId: ID.coach, createdById: ID.admin }), planTeamId: 'team-mkt' }]
    })
    const r = (await bulkUpdateTasks({ ids: [ID.task], action: 'done' })) as { success?: boolean; error?: string }
    expect(r.error).toBeUndefined()
    expect(releaseUpdate()?.data).toEqual({ waitingOnTaskId: null, waitingOn: null, waitingSince: null })
    expect(releaseAudit()?.action).toBe('TASK_WAITING')
  })
})

describe('a paused coach (Release 3)', () => {
  const LINE = 'Your coaching is paused for now. Please get in touch with the team.'
  it('keeps their own private tasks', async () => {
    asCoach(); pause.line = LINE
    db.task.findUnique.mockResolvedValue(task({ assigneeId: ID.coach, createdById: ID.coach }))
    expect(await setTaskStatus({ taskId: ID.task, group: 'DONE' })).toEqual({ success: true })
  })
  it("can't assign, re-assign, comment on or change a task shared with someone else", async () => {
    asCoach(); pause.line = LINE
    expect(await assignTask({ assigneeId: ID.amb, title: 'Call me on my own phone' })).toEqual({ error: LINE })
    db.task.findUnique.mockResolvedValue(task())
    expect(await reassignTask({ taskId: ID.task, assigneeId: ID.otherAmb })).toEqual({ error: LINE })
    expect(await addTaskComment({ taskId: ID.task, body: 'hello' })).toEqual({ error: LINE })
    expect(await saveTaskNotes({ taskId: ID.task, description: 'x' })).toEqual({ error: LINE })
    expect(await setTaskStatus({ taskId: ID.task, group: 'DONE' })).toEqual({ error: LINE })
    expect(db.task.create).not.toHaveBeenCalled()
    expect(db.adminNotification.create).not.toHaveBeenCalled()
  })
})
