import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dateMovedMessage, rosDayMoves, rosMovedLine } from './run-of-show'
import { formatDueDay } from '@/lib/tasks/core'
import { fmtPlanClock, zonedInstant } from './dates'

// F16 (QA round 3): moving the event moves the run of show by the same number of days, keeping each row's
// clock time in the plan's zone.
describe('rosDayMoves (pure)', () => {
  const rows = [
    { id: 'setup', day: '2027-02-28', startTime: '18:00' }, // the day before
    { id: 'reg', day: '2027-03-01', startTime: '07:00' }, // event day
    { id: 'wrap', day: '2027-03-02', startTime: '09:30' }, // the day after
  ]
  it('moves every row by the same number of days as the event, keeping its time', () => {
    const out = rosDayMoves(rows, '2027-03-01', '2027-03-15')
    expect(out.map((r) => [r.id, r.newDay, r.startTime])).toEqual([
      ['setup', '2027-03-14', '18:00'],
      ['reg', '2027-03-15', '07:00'],
      ['wrap', '2027-03-16', '09:30'],
    ])
  })
  it('moves earlier too, across a month and a year end', () => {
    expect(rosDayMoves([{ id: 'a', day: '2027-01-02' }], '2027-01-02', '2026-12-30').map((r) => r.newDay)).toEqual(['2026-12-30'])
  })
  it('nothing moves when the event day is unchanged or a day is not a date', () => {
    expect(rosDayMoves(rows, '2027-03-01', '2027-03-01')).toEqual([])
    expect(rosDayMoves(rows, 'bad', '2027-03-15')).toEqual([])
    expect(rosDayMoves([{ id: 'x', day: 'someday' }], '2027-03-01', '2027-03-02')).toEqual([])
  })
  it('keeps the clock time in the plan zone across a daylight-saving change (whole calendar days, not 24h steps)', () => {
    // US clocks go forward on 2027-03-14. 07:00 Chicago before = 13:00 UTC; after = 12:00 UTC, still 07:00 local.
    const [moved] = rosDayMoves([{ id: 'reg', day: '2027-03-01', startTime: '07:00' }], '2027-03-01', '2027-03-15')
    expect(moved.newDay).toBe('2027-03-15')
    expect(zonedInstant(moved.newDay, moved.startTime, 'America/Chicago').toISOString()).toBe('2027-03-15T12:00:00.000Z')
    expect(fmtPlanClock(moved.startTime, 'America/Chicago', moved.newDay)).toMatch(/^7 am /)
    // And in another plan zone the wall time is kept the same way.
    expect(zonedInstant(moved.newDay, moved.startTime, 'Europe/London').toISOString()).toBe('2027-03-15T07:00:00.000Z')
  })
})

// A5 (QA round 4): the run of show has its own line in the "what moved" notice, never folded into "and N more".
describe('rosMovedLine / dateMovedMessage (pure)', () => {
  it('says how many rows moved, to which day, times unchanged', () => {
    expect(rosMovedLine(['2027-03-15', '2027-03-15', '2027-03-15'], formatDueDay)).toBe(
      'Run of show: 3 rows moved to Mon 15 Mar, times unchanged.'
    )
    expect(rosMovedLine(['2027-03-15'], formatDueDay)).toBe('Run of show: 1 row moved to Mon 15 Mar, times unchanged.')
    expect(rosMovedLine([], formatDueDay)).toBeNull()
  })
  it('names each day when rows land on several (a range past three)', () => {
    expect(rosMovedLine(['2027-03-15', '2027-03-14'], formatDueDay)).toBe(
      'Run of show: 2 rows moved to Sun 14 Mar and Mon 15 Mar, times unchanged.'
    )
    expect(rosMovedLine(['2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16'], formatDueDay)).toBe(
      'Run of show: 4 rows moved to Sat 13 Mar to Tue 16 Mar, times unchanged.'
    )
  })
  it('keeps the run-of-show line first and whole when the task list is cut to "and 11 more"', () => {
    const items = Array.from({ length: 16 }, (_, i) => ({ title: `Task ${i + 1}`, newDue: `2027-02-${String(i + 1).padStart(2, '0')}` }))
    const msg = dateMovedMessage({ items, rosNewDays: ['2027-03-15', '2027-03-15', '2027-03-15'] }, formatDueDay)
    const [first, second] = msg.split('\n')
    expect(first).toBe('Run of show: 3 rows moved to Mon 15 Mar, times unchanged.')
    expect(second).toMatch(/^Your dates moved with it: Task 1 \(now Mon 1 Feb\);.*; and 11 more\.$/)
    expect(second).not.toContain('Run of show')
  })
  it('tasks only, or run of show only', () => {
    expect(dateMovedMessage({ items: [{ title: 'Book the AV', newDue: '2027-03-01' }], rosNewDays: [] }, formatDueDay)).toBe(
      'Your dates moved with it: Book the AV (now Mon 1 Mar).'
    )
    expect(dateMovedMessage({ items: [], rosNewDays: ['2027-03-15'] }, formatDueDay)).toBe(
      'Run of show: 1 row moved to Mon 15 Mar, times unchanged.'
    )
  })
})

// ---------------------------------------------------------------------------
// movePlanDates / movePlanForEvent against a fake database
// ---------------------------------------------------------------------------

const db = vi.hoisted(() => ({
  rosUpdates: [] as { id: string; day: string }[],
  rosFind: 0,
  audit: [] as unknown[],
}))
const notifyDateMoved = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))
// The loaders here never read guests; mocked so these tests don't depend on the guests module.
vi.mock('./guests', () => ({ guestAccessFor: () => 'COUNTS' }))
vi.mock('./guests-server', () => ({ guestCounts: vi.fn(), guestTeamsOf: () => [] }))
vi.mock('./notify', () => ({ notifyDateMoved, notifyAddedToTeam: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    eventPlan: {
      findUnique: async (a: { where: { id?: string; eventId?: string } }) =>
        a.where.eventId
          ? { id: 'p1' }
          : { id: 'p1', projectId: 'proj', timeZone: 'America/Chicago', teams: [{ id: 't1', leadId: 'lead' }], event: { name: 'Summit' } },
    },
    task: {
      findMany: async () => [
        { id: 'task1', title: 'Book the AV', assigneeId: 'owner', dueOffsetDays: -14, status: 'TODO', dueDate: new Date('2027-02-15T00:00:00Z') },
      ],
      update: (a: unknown) => a,
    },
    projectMilestone: { findMany: async () => [], update: (a: unknown) => a },
    runOfShowItem: {
      findMany: async () => {
        db.rosFind++
        return [
          { id: 'reg', day: '2027-03-01', startTime: '07:00', title: 'Registration', ownerId: 'owner', archivedAt: null },
          { id: 'old', day: '2027-02-28', startTime: '18:00', title: 'Old row', ownerId: 'owner', archivedAt: new Date() },
        ]
      },
      update: (a: { where: { id: string }; data: { day: string } }) => {
        db.rosUpdates.push({ id: a.where.id, ...a.data })
        return a
      },
    },
    auditLog: { create: (a: unknown) => { db.audit.push(a); return a } },
    $transaction: async (ops: unknown[]) => ops,
  },
  default: {},
}))

import { movePlanDates, movePlanForEvent } from './server'

beforeEach(() => {
  db.rosUpdates = []
  db.rosFind = 0
  db.audit = []
  notifyDateMoved.mockClear()
})

describe('movePlanDates (run of show moves with the event)', () => {
  it('moves run-of-show rows by the same days, keeping the time, and lists live rows in the notice', async () => {
    const { moved, runOfShow } = await movePlanDates('p1', '2027-03-15', 'actor', { fromEventDay: '2027-03-01' })
    expect(runOfShow).toBe(1)
    expect(db.rosUpdates).toEqual([
      { id: 'reg', day: '2027-03-15' },
      { id: 'old', day: '2027-03-14' },
    ])
    expect(db.rosUpdates.every((u) => !('startTime' in u))).toBe(true)
    const notice = notifyDateMoved.mock.calls[0][1] as {
      moved: { ownerId: string; title: string; newDue: string }[]
      runOfShow: { ownerId: string; newDay: string }[]
    }
    // A5: run-of-show rows go on their own list (their own line in the notice), not among the tasks.
    expect(notice.moved.some((m) => m.title.startsWith('Run of show'))).toBe(false)
    expect(notice.runOfShow).toEqual([{ ownerId: 'owner', newDay: '2027-03-15' }]) // the archived row moves but is not listed
    expect(notice.moved.some((m) => m.title === 'Book the AV' && m.newDue === '2027-03-01')).toBe(true)
    expect(moved).toBe(2) // one task + one live run-of-show row
    const details = JSON.parse((db.audit[0] as { data: { details: string } }).data.details)
    expect(details).toMatchObject({ eventDay: '2027-03-15', from: '2027-03-01', tasks: 1, runOfShow: 2 })
  })
  it('without the old day (a catch-up re-run) the run of show is left alone', async () => {
    await movePlanDates('p1', '2027-03-15', 'actor')
    expect(db.rosFind).toBe(0)
    expect(db.rosUpdates).toEqual([])
  })
  it('the same day again moves no run-of-show row', async () => {
    await movePlanDates('p1', '2027-03-01', 'actor', { fromEventDay: '2027-03-01' })
    expect(db.rosUpdates).toEqual([])
  })
})

describe('movePlanForEvent (updateEvent, updateCoachEvent)', () => {
  it('passes the old day, so the run of show moves with the event', async () => {
    await movePlanForEvent('e1', new Date('2027-03-01T15:00:00Z'), new Date('2027-03-08T15:00:00Z'), 'actor')
    expect(db.rosUpdates).toEqual([
      { id: 'reg', day: '2027-03-08' },
      { id: 'old', day: '2027-03-07' },
    ])
  })
  it('a time-only change (same day) moves nothing', async () => {
    await movePlanForEvent('e1', new Date('2027-03-01T15:00:00Z'), new Date('2027-03-01T18:00:00Z'), 'actor')
    expect(db.rosUpdates).toEqual([])
    expect(notifyDateMoved).not.toHaveBeenCalled()
  })
})
