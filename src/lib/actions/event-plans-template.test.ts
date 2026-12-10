import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// "Add from template" (QA 2026-12-10): suggestions whose date has already gone are created due today in the
// plan's zone only with startPastFromToday; without it they keep their real date.
// Meeting plan, event day Sat 19 Dec 2026, plan zone America/Chicago. "Now" = 9 Dec 2026 03:00 UTC
// = 8 Dec 21:00 in Chicago, so the plan's today is 8 Dec (UTC would say 9 Dec).
const { state, db } = vi.hoisted(() => {
  const state = { session: null as null | { user: { id: string; role: string } } }
  const plan = {
    id: 'P1',
    kind: 'MEETING',
    timeZone: 'America/Chicago',
    projectId: 'proj1',
    eventId: 'e1',
    eventLeadId: 'admin',
    safeguardingLeadId: null,
    archivedAt: null,
    event: { id: 'e1', name: 'Board meeting', startDate: new Date('2026-12-19T00:00:00Z'), location: null },
    teams: [{ id: 'mtg', name: 'Meeting', leadId: 'admin', adultsOnly: false, members: [{ userId: 'admin' }] }],
  }
  const db = {
    featureConfig: { findUnique: vi.fn(async () => ({ isEnabled: true })) },
    eventPlan: { findUnique: vi.fn(async () => plan) },
    planTeam: { findUnique: vi.fn(async () => ({ planId: 'P1' })) },
    ambassador: { findMany: vi.fn(async () => []) },
    user: { findMany: vi.fn(async () => []) },
    task: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: { title: string; dueDate: Date } }) => ({ id: `t-${data.title}`, title: data.title, dueDate: data.dueDate })),
    },
    auditLog: { create: vi.fn(async () => ({})) },
    $transaction: vi.fn(async (arg: unknown) => (Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => unknown)(db))),
  }
  return { state, db }
})

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => state.session) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db, withPushTag: (_t: string, fn: () => Promise<unknown>) => fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { addTasksFromTemplate } from './event-plans'

const created = () =>
  Object.fromEntries(
    db.task.create.mock.calls.map((c) => {
      const d = (c[0] as { data: { title: string; dueDate: Date; dueOffsetDays: number } }).data
      return [d.title, [d.dueDate.toISOString().slice(0, 10), d.dueOffsetDays]]
    })
  )

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-09T03:00:00Z'))
  state.session = { user: { id: 'admin', role: 'ADMIN' } }
})
afterEach(() => vi.useRealTimers())

// Meeting template: 'Agree the goal of the meeting' -21 (28 Nov), 'Send the agenda' -3 (16 Dec),
// 'Book the room or video link' -14 (5 Dec), 'Collect agenda items' -7 (12 Dec).
const titles = ['Agree the goal of the meeting', 'Book the room or video link', 'Collect agenda items', 'Send the agenda']

describe('addTasksFromTemplate and past-dated suggestions', () => {
  it('with startPastFromToday: past ones are due today in the plan zone (8 Dec, not UTC 9 Dec); others keep their dates', async () => {
    expect(await addTasksFromTemplate({ teamId: 'mtg', titles, startPastFromToday: true })).toEqual({ ok: true, data: { added: 4 } })
    expect(created()).toEqual({
      'Agree the goal of the meeting': ['2026-12-08', -11],
      'Book the room or video link': ['2026-12-08', -11],
      'Collect agenda items': ['2026-12-12', -7],
      'Send the agenda': ['2026-12-16', -3],
    })
  })

  it('without the flag, past titles sent on purpose keep their real date', async () => {
    expect(await addTasksFromTemplate({ teamId: 'mtg', titles })).toEqual({ ok: true, data: { added: 4 } })
    expect(created()).toMatchObject({
      'Agree the goal of the meeting': ['2026-11-28', -21],
      'Book the room or video link': ['2026-12-05', -14],
    })
  })
})
