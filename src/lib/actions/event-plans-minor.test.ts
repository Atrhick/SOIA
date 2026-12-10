import { beforeEach, describe, expect, it, vi } from 'vitest'

// Event plans, server side (QA 2026-12-10): an under-18's task waits only on its own team's tasks and people,
// and an under-18 reads plan-task comments with contacts removed.
// Plan P1: Marketing (lead Lee; members Mia (15), Avery), Budget (lead Bea, adults only). Safeguarding lead Sam.
const { state, db } = vi.hoisted(() => {
  const state = { session: null as null | { user: { id: string; role: string; isImpersonating?: boolean } } }
  const fifteen = new Date(new Date().getFullYear() - 15, 0, 15)
  const plan = {
    id: 'P1',
    projectId: 'proj1',
    eventId: 'e1',
    eventLeadId: 'admin',
    safeguardingLeadId: 'sam',
    archivedAt: null,
    event: { id: 'e1', name: 'Summit', startDate: new Date('2027-04-24T00:00:00Z'), location: null },
    teams: [
      { id: 'mkt', name: 'Marketing', leadId: 'lee', adultsOnly: false, members: [{ userId: 'mia' }, { userId: 'avery' }, { userId: 'lee' }] },
      { id: 'budget', name: 'Budget', leadId: 'bea', adultsOnly: true, members: [{ userId: 'bea' }] },
    ],
  }
  const TASKS: Record<string, Record<string, unknown>> = {
    'mia-task': { id: 'mia-task', title: 'Invite 5 friends', projectId: 'proj1', planTeamId: 'mkt', assigneeId: 'mia', createdById: 'lee', assignedById: 'lee', archivedAt: null, waitingSince: null, waitingOnTaskId: null, waitingOnUserId: null, status: 'TODO' },
    'poster': { id: 'poster', title: 'Make the poster', projectId: 'proj1', planTeamId: 'mkt', assigneeId: 'avery', createdById: 'lee', assignedById: 'lee', archivedAt: null, status: 'TODO' },
    'insurance': { id: 'insurance', title: 'Get the insurance quote', projectId: 'proj1', planTeamId: 'budget', assigneeId: 'bea', createdById: 'bea', assignedById: 'bea', archivedAt: null, status: 'TODO' },
    'avery-task': { id: 'avery-task', title: 'Book the photographer', projectId: 'proj1', planTeamId: 'mkt', assigneeId: 'avery', createdById: 'lee', assignedById: 'lee', archivedAt: null, waitingSince: null, waitingOnTaskId: null, waitingOnUserId: null, status: 'TODO' },
  }
  const db = {
    featureConfig: { findUnique: vi.fn(async () => ({ isEnabled: true })) },
    eventPlan: { findUnique: vi.fn(async () => plan) },
    ambassador: {
      findMany: vi.fn(async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.includes('mia')
          ? [{ userId: 'mia', dateOfBirth: fifteen, parentUserId: null, parentFirstName: null, parentLastName: null, parentEmail: null, parentPhone: null }]
          : []),
    },
    user: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({ id, email: `${id}@example.com`, role: 'AMBASSADOR', extraRoles: [], status: 'ACTIVE' }))),
    },
    task: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => TASKS[where.id] ?? null),
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => TASKS[where.id] ?? null),
      update: vi.fn(async () => ({})),
    },
    auditLog: { create: vi.fn(async () => ({})) },
    taskComment: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (arg: unknown) => (Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => unknown)(db))),
  }
  return { state, db }
})

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => state.session) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db, withPushTag: (_t: string, fn: () => Promise<unknown>) => fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { getPlanTaskComments, setTaskBlocker, updatePlanTask } from './event-plans'
import { MINOR_BLOCKER_MOVE, MINOR_BLOCKER_OTHER_TEAM, MINOR_BLOCKER_PERSON } from '@/lib/event-plans/safeguarding'

const as = (id: string, role: string) => (state.session = { user: { id, role } })

beforeEach(() => {
  vi.clearAllMocks()
})

describe("an under-18's task waits only on her own team", () => {
  it("refuses another team's task (the adults-only Budget team)", async () => {
    as('admin', 'ADMIN')
    expect(await setTaskBlocker({ taskId: 'mia-task', waitingOnTaskId: 'insurance' })).toEqual({ ok: false, error: MINOR_BLOCKER_OTHER_TEAM })
    expect(db.task.update).not.toHaveBeenCalled()
  })

  it('refuses a person outside her team', async () => {
    as('admin', 'ADMIN')
    expect(await setTaskBlocker({ taskId: 'mia-task', waitingOnUserId: 'bea' })).toEqual({ ok: false, error: MINOR_BLOCKER_PERSON })
  })

  it('allows her own team\'s task, her team lead and the safeguarding lead', async () => {
    as('admin', 'ADMIN')
    expect(await setTaskBlocker({ taskId: 'mia-task', waitingOnTaskId: 'poster' })).toEqual({ ok: true })
    expect(await setTaskBlocker({ taskId: 'mia-task', waitingOnUserId: 'lee' })).toEqual({ ok: true })
    expect(await setTaskBlocker({ taskId: 'mia-task', waitingOnUserId: 'sam' })).toEqual({ ok: true })
  })

  it("an adult's task may still wait on another team's task", async () => {
    as('admin', 'ADMIN')
    expect(await setTaskBlocker({ taskId: 'avery-task', waitingOnTaskId: 'insurance' })).toEqual({ ok: true })
  })

  it("re-assigning a task that waits on another team's task to her is refused until the wait is cleared", async () => {
    as('admin', 'ADMIN')
    db.task.findUnique.mockResolvedValueOnce({
      id: 'avery-task', title: 'Book the photographer', projectId: 'proj1', planTeamId: 'mkt', assigneeId: 'avery', createdById: 'lee',
      assignedById: 'lee', archivedAt: null, status: 'TODO', waitingOnTaskId: 'insurance', waitingOnUserId: null, dueOffsetDays: -10,
    })
    expect(await updatePlanTask({ taskId: 'avery-task', assigneeId: 'mia' })).toEqual({ ok: false, error: MINOR_BLOCKER_MOVE })
  })
})

describe('plan-task comments read by an under-18', () => {
  it('have phone numbers and emails removed; an adult reads them whole', async () => {
    db.taskComment.findMany.mockResolvedValue([
      { id: 'c1', authorId: 'lee', body: 'reach me on 702-555-0199 or qa-adult@example.org', createdAt: new Date() },
    ] as never)
    as('mia', 'AMBASSADOR')
    const minor = await getPlanTaskComments({ taskId: 'mia-task' })
    expect(JSON.stringify(minor)).not.toMatch(/702-555|qa-adult/)
    as('lee', 'AMBASSADOR')
    const adult = await getPlanTaskComments({ taskId: 'mia-task' })
    expect(JSON.stringify(adult)).toContain('702-555-0199')
  })
})
