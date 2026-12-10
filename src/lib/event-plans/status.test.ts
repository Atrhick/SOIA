import { describe, expect, it } from 'vitest'
import { STATUS_LEGEND, STATUS_META, blockerDoneNotices, buildAgenda, minorCarryOnMessage, nextCheckIn, suggestStatus } from './status'
import type { PlanTaskDTO, TeamUpdateDTO } from './types'

function task(p: Partial<PlanTaskDTO> & { id: string }): PlanTaskDTO {
  return {
    title: p.id,
    teamId: 't1',
    teamName: 'Venue',
    owner: null,
    group: 'TODO',
    dueDay: null,
    dueOffsetDays: null,
    overdue: false,
    waitingOn: null,
    waitingSince: null,
    waitingDays: null,
    waitingOnTask: null,
    waitingOnUser: null,
    blocks: [],
    commentCount: 0,
    canEdit: false,
    ...p,
  }
}

function update(p: Partial<TeamUpdateDTO>): TeamUpdateDTO {
  return {
    teamId: 't1',
    teamName: 'Venue',
    lead: { id: 'u', name: 'U', initials: 'U' },
    status: null,
    suggested: 'ON_TRACK',
    done: null,
    next: null,
    needsHelp: null,
    updated: false,
    ...p,
  }
}

describe('suggestStatus', () => {
  it('Behind beats At risk beats On track', () => {
    expect(suggestStatus({ overdueTasks: 0, overdueMilestones: 0 })).toBe('ON_TRACK')
    expect(suggestStatus({ overdueTasks: 2, overdueMilestones: 0 })).toBe('AT_RISK')
    expect(suggestStatus({ overdueTasks: 0, overdueMilestones: 1 })).toBe('BEHIND')
    expect(suggestStatus({ overdueTasks: 3, overdueMilestones: 1 })).toBe('BEHIND')
  })
  it('has word, shape and colours for each status', () => {
    expect(STATUS_META.BEHIND).toMatchObject({ word: 'Behind', shape: '▲', text: '#B91C1C', bg: '#FEF2F2' })
    expect(STATUS_META.ON_TRACK.className).toContain('#15803D')
    expect(STATUS_LEGEND).toContain('◆ At risk: a task is overdue')
  })
})

describe('nextCheckIn', () => {
  // 2026-12-09 is a Wednesday; 2026-12-08 a Tuesday.
  it('finds the next weekday', () => {
    expect(nextCheckIn(2, '18:00', '2026-12-09')).toBe('2026-12-15')
    expect(nextCheckIn(4, '18:00', '2026-12-09')).toBe('2026-12-10')
  })
  it('keeps check-in day current all day, before, during and after the call', () => {
    expect(nextCheckIn(2, '18:00', '2026-12-08')).toBe('2026-12-08')
    expect(nextCheckIn(2, '18:00', '2026-12-08', 17 * 60 + 59)).toBe('2026-12-08')
    expect(nextCheckIn(2, '18:00', '2026-12-08', 18 * 60)).toBe('2026-12-08')
    expect(nextCheckIn(2, '18:00', '2026-12-08', 23 * 60 + 59)).toBe('2026-12-08')
  })
  it('moves to next week the day after', () => {
    expect(nextCheckIn(2, '18:00', '2026-12-09', 0)).toBe('2026-12-15')
  })
})

describe('buildAgenda', () => {
  it('lists overdue open tasks, waiting longest first, and needs-help updates', () => {
    const agenda = buildAgenda(
      [
        task({ id: 'contract', overdue: true, dueDay: '2026-12-05', waitingSince: '2026-12-03T00:00:00Z', waitingDays: 6 }),
        task({ id: 'av', overdue: true, dueDay: '2026-12-07' }),
        task({ id: 'prices', waitingSince: '2026-11-30T00:00:00Z', waitingDays: 9 }),
        task({ id: 'floor', waitingSince: '2026-12-07T00:00:00Z', waitingDays: 2, waitingOnUser: { id: 'j', name: 'Julio', initials: 'J' } }),
        task({ id: 'done-late', overdue: true, group: 'DONE' }),
        task({ id: 'done-waiting', group: 'DONE', waitingSince: '2026-11-01T00:00:00Z', waitingDays: 30 }),
      ],
      [update({ teamName: 'Budget', needsHelp: 'Need a decision on the contingency' }), update({ needsHelp: '  ' })]
    )
    expect(agenda.overdue.map((t) => t.id)).toEqual(['contract', 'av'])
    expect(agenda.waiting.map((t) => t.id)).toEqual(['prices', 'contract', 'floor'])
    expect(agenda.needsDecision).toEqual([{ teamName: 'Budget', text: 'Need a decision on the contingency' }])
  })
})

describe('buildAgenda ignores a blocker that is done', () => {
  it('drops a task whose only reason to wait is a done task; keeps open blockers and people', () => {
    const agenda = buildAgenda(
      [
        task({ id: 'blocker', group: 'DONE' }),
        task({ id: 'freed', waitingSince: '2026-12-09T00:00:00Z', waitingDays: 0, waitingOnTask: { id: 'blocker', title: 'blocker' } }),
        task({ id: 'open-blocker' }),
        task({ id: 'still', waitingSince: '2026-12-08T00:00:00Z', waitingDays: 1, waitingOnTask: { id: 'open-blocker', title: 'open-blocker' } }),
        task({
          id: 'person-too',
          waitingSince: '2026-12-07T00:00:00Z',
          waitingDays: 2,
          waitingOnTask: { id: 'blocker', title: 'blocker' },
          waitingOnUser: { id: 'j', name: 'Julio', initials: 'J' },
        }),
      ],
      []
    )
    expect(agenda.waiting.map((t) => t.id)).toEqual(['person-too', 'still'])
  })
})

describe('blockerDoneNotices', () => {
  it('tells each waiting assignee, never the person who finished it', () => {
    const notices = blockerDoneNotices(
      { id: 'floor', title: 'Share the floor plan' },
      [
        { id: 'av', title: 'Book the AV supplier', assigneeId: 'julio' },
        { id: 'signs', title: 'Order signage', assigneeId: 'lina' },
        { id: 'none', title: 'Nobody has it', assigneeId: null },
      ],
      'lina'
    )
    expect(notices).toEqual([
      { userId: 'julio', taskId: 'av', message: 'Share the floor plan is done. You can carry on with Book the AV supplier.' },
    ])
  })
})

describe('minorCarryOnMessage', () => {
  it("names only the under-18's own task, never what it waited on", () => {
    expect(minorCarryOnMessage('Make the poster.')).toBe('What your task was waiting on is done. You can carry on with Make the poster.')
  })
})
