import { describe, expect, it } from 'vitest'
import { callsNeedOutcomeWhere, needsYouRows, overdueTasksWhere, type NeedsYouCounts } from './needs-you'

const zero: NeedsYouCounts = {
  programPagesOurMove: 0,
  programPagesStalled: 0,
  supportUnassigned: 0,
  supportWaitingOnTeam: 0,
  callsNeedOutcome: 0,
  pendingAmbassadors: 0,
  overdueTasks: 0,
  paymentsWaiting: 0,
}

describe('needsYouRows', () => {
  it('is empty when nothing is waiting', () => {
    expect(needsYouRows(zero)).toEqual([])
  })

  it('keeps only rows above 0, and each line names its count', () => {
    const rows = needsYouRows({ ...zero, programPagesOurMove: 3, overdueTasks: 1 })
    expect(rows.map((r) => r.text)).toEqual(['3 program pages waiting on the team', '1 overdue task'])
    expect(rows[0].href).toBe('/admin/program-pages?show=our-move')
    expect(rows[1].href).toBe('/admin/tasks?due=overdue')
  })

  it('uses the singular for one', () => {
    const rows = needsYouRows({ ...zero, supportUnassigned: 1, pendingAmbassadors: 1, callsNeedOutcome: 2 })
    expect(rows.map((r) => r.text)).toEqual([
      '1 support message nobody has picked up',
      '2 discovery calls with no outcome recorded',
      '1 ambassador waiting for review',
    ])
  })

  it('links every row to the page that deals with it', () => {
    const all = needsYouRows({
      programPagesOurMove: 1, programPagesStalled: 1, supportUnassigned: 1, supportWaitingOnTeam: 1,
      callsNeedOutcome: 1, pendingAmbassadors: 1, overdueTasks: 1, paymentsWaiting: 1,
    })
    expect(all.map((r) => r.href)).toEqual([
      '/admin/support?filter=new',
      '/admin/support?filter=open',
      '/admin/discovery-calls?who=all',
      '/admin/program-pages?show=our-move',
      '/admin/program-pages?show=stalled',
      '/admin/ambassadors?filter=PENDING',
      '/admin/journey-payments',
      '/admin/tasks?due=overdue',
    ])
  })
})

describe('wheres', () => {
  it('overdue tasks: open, not archived, due before today', () => {
    expect(overdueTasksWhere('2026-12-09')).toEqual({
      archivedAt: null,
      dueDate: { lt: new Date('2026-12-09T00:00:00.000Z') },
      status: { not: 'COMPLETED' },
    })
  })
  it('calls needing an outcome: booked and already started', () => {
    const now = new Date('2026-12-09T15:00:00Z')
    expect(callsNeedOutcomeWhere(now)).toEqual({ status: 'BOOKED', startsAt: { lte: now } })
  })
})
