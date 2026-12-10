import { describe, expect, it } from 'vitest'
import {
  autoResult, biggestDifferences, canAddLesson, canAnswerTeamDebrief, canCloseDebrief, canEditDebrief, canRemind, canReopenDebrief,
  canSeeDebrief, canSetDebriefDetails, defaultGoals, funderSummary, goalStatus, goalsWithResults, latenessStatus, lessonTaskDue,
  parseGoalNumber, readGoals, saveTemplateNote, scrubPeople, viewOnlyDebrief, type DebriefPageDTO,
} from './debrief'
import type { DebriefNumbersDTO } from './types'

const NUMBERS: DebriefNumbersDTO = {
  registered: 146, attended: 128, minorsAttended: 71,
  plannedCostCents: 3_000_000, actualCostCents: 2_860_000, plannedIncomeCents: 2_350_000, actualIncomeCents: 2_902_000, frozen: false,
}

describe('goalStatus', () => {
  it('reads numbers people type', () => {
    expect(parseGoalNumber('150')).toBe(150)
    expect(parseGoalNumber('$1,200')).toBe(1200)
    expect(parseGoalNumber('+$420')).toBe(420)
    expect(parseGoalNumber('−$6,500')).toBe(-6500)
    expect(parseGoalNumber('85%')).toBe(85)
    expect(parseGoalNumber('Break even')).toBe(0)
    expect(parseGoalNumber('Every speaker stayed')).toBeNull()
    expect(parseGoalNumber('')).toBeNull()
  })
  it('Met at or above the goal', () => {
    expect(goalStatus('60', '71')).toBe('MET')
    expect(goalStatus('150', '150')).toBe('MET')
    expect(goalStatus('Break even', '+$420')).toBe('MET')
  })
  it('Close when no more than 10% below', () => {
    expect(goalStatus('150', '146')).toBe('CLOSE')
    expect(goalStatus('135', '128')).toBe('CLOSE')
    expect(goalStatus('100', '90')).toBe('CLOSE')
  })
  it('Short when more than 10% below', () => {
    expect(goalStatus('100', '89')).toBe('SHORT')
    expect(goalStatus('30', '22')).toBe('SHORT')
    expect(goalStatus('Break even', '−$1')).toBe('SHORT')
  })
  it('no status when a side is not a number', () => {
    expect(goalStatus('', '12')).toBe('NONE')
    expect(goalStatus('150', '')).toBe('NONE')
    expect(goalStatus('More smiles', 'Lots')).toBe('NONE')
  })
})

describe('goal rows', () => {
  it('starts with the four automatic rows', () => {
    const g = defaultGoals(150)
    expect(g.map((r) => r.auto)).toEqual(['REGISTERED', 'ATTENDED', 'MINORS', 'BUDGET'])
    expect(g[0].goal).toBe('150')
    expect(defaultGoals(null)[0].goal).toBe('')
  })
  it('fills automatic results from the numbers', () => {
    expect(autoResult('REGISTERED', NUMBERS)).toBe('146')
    expect(autoResult('ATTENDED', NUMBERS)).toBe('128')
    expect(autoResult('MINORS', NUMBERS)).toBe('71')
    expect(autoResult('BUDGET', NUMBERS)).toBe('+$420')
    expect(autoResult('BUDGET', { ...NUMBERS, actualCostCents: null, actualIncomeCents: null })).toBe('')
  })
  it('keeps typed goals, ignores a typed result on an automatic row, keeps custom rows', () => {
    const stored = [
      { id: 'x', measure: 'Hacked', goal: '135', result: '9999', note: 'n', auto: 'ATTENDED' as const },
      { id: 'c1', measure: 'Follow-ups started', goal: '30', result: '22', note: null, auto: null },
    ]
    const rows = goalsWithResults(stored, NUMBERS, 150)
    expect(rows).toHaveLength(5)
    const att = rows.find((r) => r.auto === 'ATTENDED')!
    expect(att.measure).toBe('Attended')
    expect(att.result).toBe('128')
    expect(att.status).toBe('CLOSE')
    expect(rows[4].status).toBe('SHORT')
  })
  it('drops stored rows that do not fit', () => {
    expect(readGoals([{ id: 'a', measure: 'Ok', goal: '1', result: '1', note: null, auto: null }, { bad: true }, 'x'])).toHaveLength(1)
    expect(readGoals(null)).toEqual([])
  })
})

describe('latenessStatus', () => {
  it('buckets', () => {
    expect(latenessStatus('2026-12-15', '2026-12-15')).toEqual({ status: 'ON_TIME', lateDays: 0 })
    expect(latenessStatus('2026-12-15', '2026-12-10')).toEqual({ status: 'ON_TIME', lateDays: 0 })
    expect(latenessStatus('2026-12-15', '2026-12-16')).toEqual({ status: 'MINOR', lateDays: 1 })
    expect(latenessStatus('2026-12-15', '2026-12-18')).toEqual({ status: 'MINOR', lateDays: 3 })
    expect(latenessStatus('2026-12-05', '2026-12-16')).toEqual({ status: 'LATE', lateDays: 11 })
    expect(latenessStatus('2026-12-05', null)).toEqual({ status: 'OPEN', lateDays: null })
  })
})

describe('biggestDifferences', () => {
  const line = (name: string, planned: number, actual: number) => ({ name, plannedCents: planned, actualCents: actual })
  it('the 4 largest absolute differences, none that match the plan', () => {
    const lines = [
      line('Insurance', 1500, 1500),
      line('Contingency', 3000, 0),
      line('Donations', 0, 2720),
      line('Sponsors', 0, 2000),
      line('Speaker travel', 3500, 4300),
      line('Tickets', 1000, 1800),
      line('Catering', 6500, 5900),
    ]
    expect(biggestDifferences(lines).map((l) => l.name)).toEqual(['Contingency', 'Donations', 'Sponsors', 'Speaker travel'])
    expect(biggestDifferences([line('Same', 5, 5)])).toEqual([])
  })
  it('ties go by name', () => {
    expect(biggestDifferences([line('B', 0, 10), line('A', 10, 0)], 1)[0].name).toBe('A')
  })
})

describe('who may do what', () => {
  it('under-18s never get the debrief', () => {
    expect(canSeeDebrief('MINOR', true)).toBe(false)
    expect(canSeeDebrief('MEMBER', true)).toBe(false)
    expect(canSeeDebrief(null, false)).toBe(false)
    expect(canSeeDebrief('MEMBER', false)).toBe(true)
  })
  it('fill in: adult lead or member of that team, open, not closed', () => {
    const team = { leadId: 'lead', memberIds: ['lead', 'adult', 'mia'] }
    const base = { role: 'MEMBER' as const, viewerId: 'adult', viewerIsMinor: false, team, isOpen: true, closed: false }
    expect(canAnswerTeamDebrief(base)).toBe(true)
    expect(canAnswerTeamDebrief({ ...base, role: 'TEAM_LEAD', viewerId: 'lead' })).toBe(true)
    expect(canAnswerTeamDebrief({ ...base, role: 'MINOR', viewerId: 'mia', viewerIsMinor: true })).toBe(false)
    expect(canAnswerTeamDebrief({ ...base, viewerId: 'mia', viewerIsMinor: true })).toBe(false)
    expect(canAnswerTeamDebrief({ ...base, role: 'ADMIN', viewerId: 'boss' })).toBe(false) // not on the team
    expect(canAnswerTeamDebrief({ ...base, isOpen: false })).toBe(false)
    expect(canAnswerTeamDebrief({ ...base, closed: true })).toBe(false)
  })
  it('plan-level edits: admin, event lead, facilitator; never once closed', () => {
    const b = { viewerId: 'u', facilitatorId: null, closed: false }
    expect(canEditDebrief({ ...b, role: 'ADMIN' })).toBe(true)
    expect(canEditDebrief({ ...b, role: 'EVENT_LEAD' })).toBe(true)
    expect(canEditDebrief({ ...b, role: 'TEAM_LEAD' })).toBe(false)
    expect(canEditDebrief({ ...b, role: 'TEAM_LEAD', facilitatorId: 'u' })).toBe(true)
    expect(canEditDebrief({ ...b, role: 'MINOR', facilitatorId: 'u' })).toBe(false)
    expect(canEditDebrief({ ...b, role: 'ADMIN', closed: true })).toBe(false)
    expect(canSetDebriefDetails('EVENT_LEAD')).toBe(true)
    expect(canSetDebriefDetails('TEAM_LEAD')).toBe(false)
  })
  it('close: admin or event lead, from the event day, once; reopen: admins only', () => {
    expect(canCloseDebrief({ role: 'EVENT_LEAD', isOpen: true, closed: false })).toBe(true)
    expect(canCloseDebrief({ role: 'ADMIN', isOpen: false, closed: false })).toBe(false)
    expect(canCloseDebrief({ role: 'TEAM_LEAD', isOpen: true, closed: false })).toBe(false)
    expect(canCloseDebrief({ role: 'ADMIN', isOpen: true, closed: true })).toBe(false)
    expect(canReopenDebrief({ role: 'ADMIN', closed: true })).toBe(true)
    expect(canReopenDebrief({ role: 'EVENT_LEAD', closed: true })).toBe(false)
  })
  it('remind: once a day, after asking, while the lead has not sent, never yourself', () => {
    const b = { canEdit: true, viewerId: 'admin', leadId: 'julio', askedAt: '2027-04-24T10:00:00Z', leadSent: false, lastReminderDay: '2027-04-25', todayKey: '2027-04-26' }
    expect(canRemind(b)).toBe(true)
    expect(canRemind({ ...b, lastReminderDay: '2027-04-26' })).toBe(false)
    expect(canRemind({ ...b, askedAt: null })).toBe(false)
    expect(canRemind({ ...b, leadSent: true })).toBe(false)
    expect(canRemind({ ...b, canEdit: false })).toBe(false)
    expect(canRemind({ ...b, viewerId: 'julio' })).toBe(false)
  })
  it('lessons: editors for any team, a team lead for their own', () => {
    expect(canAddLesson({ canEdit: true, viewerId: 'u', teamLeadId: null, closed: false })).toBe(true)
    expect(canAddLesson({ canEdit: false, viewerId: 'u', teamLeadId: 'u', closed: false })).toBe(true)
    expect(canAddLesson({ canEdit: false, viewerId: 'u', teamLeadId: 'v', closed: false })).toBe(false)
    expect(canAddLesson({ canEdit: true, viewerId: 'u', teamLeadId: null, closed: true })).toBe(false)
  })
  it('lesson to task: the offset from the event day', () => {
    expect(lessonTaskDue('2027-04-24', 1)).toBe('2027-04-25')
    expect(lessonTaskDue('2027-04-24', 7)).toBe('2027-05-01')
    expect(lessonTaskDue('2027-04-24', -2)).toBe('2027-04-22')
  })
})

const PAGE: DebriefPageDTO = {
  planId: 'p', eventName: 'Leadership Summit', eventDay: '2027-04-24', today: '2027-04-26', viewerId: 'ben', viewerIsAdmin: false,
  eventLead: { id: 'shirley', name: 'Shirley Smith', initials: 'SS' },
  isOpen: true, opensOn: '2027-04-24', meetingDay: '2027-04-26', heldOn: '2027-04-26', heldAt: '18:00',
  facilitator: { id: 'lina', name: 'Lina Lopez', initials: 'LL' },
  goals: goalsWithResults([{ id: 'c', measure: 'Volunteer hours', goal: '200', result: '236', note: 'Thanks to Ben Carson and mia', auto: null }], NUMBERS, 150),
  numbers: NUMBERS,
  decisions: [{ id: 'd', decision: 'Theme decided by Shirley', decidedOn: '2026-12-01', decidedBy: 'Shirley Smith' }],
  timeline: [{ name: 'Venue contract signed', dueDay: '2026-12-05', doneDay: '2026-12-16', lateDays: 11, status: 'LATE' }],
  tasksDone: 108, tasksTotal: 112,
  teams: [{
    teamId: 't', teamName: 'Registration', lead: { id: 'ben', name: 'Ben Carson', initials: 'BC' }, state: 'IN',
    leadAnswer: { userId: 'ben', name: 'Ben Carson', isLead: true, wentWell: 'SECRET ANSWER', toChange: 'x', toKeep: 'y', numbersNote: null, submittedAt: '2027-04-25T10:00:00Z' },
    others: [], lastReminderAt: null, canAnswer: true, canRemind: false,
  }],
  lessons: [{
    id: 'l', text: 'Ask Ben Carson (ben@example.com, 555-123-4567) to print badges early', kind: 'TASK_NOTE', teamId: 't', teamName: 'Registration',
    taskTitle: 'Print badges', offsetDays: null, includeInTemplate: true, taskId: null, decisionId: null, canEdit: true, canMakeTask: false, canLogDecision: false,
  }],
  askedAt: '2027-04-24T10:00:00Z', closedAt: null, canEditPlanLevel: true, canClose: true, canSaveTemplate: true, savedTemplate: null,
  budget: { costs: [], income: [], biggest: [] }, tasksClosed: 4, decisionsTotal: 1,
  mine: { t: null }, adults: [{ id: 'ben', name: 'Ben Carson' }], taskTitles: [], lessonTeams: [], canSetDetails: true, canReopen: false,
  canAsk: true, canAddLesson: true, templatePreview: null,
}

describe('funders print', () => {
  const names = ['Shirley Smith', 'Lina Lopez', 'Ben Carson', 'Mia Jones']
  it('leaves out team answers, decisions and the facilitator, and names only the event lead', () => {
    const s = funderSummary(PAGE, names)
    const json = JSON.stringify(s)
    expect(json).not.toContain('SECRET ANSWER')
    expect(json).not.toContain('Theme decided')
    expect(json).not.toContain('Lina')
    expect(json).not.toContain('Ben')
    expect(json).not.toMatch(/mia/i)
    expect(json).not.toContain('@')
    expect(json).not.toContain('4567')
    expect(s.eventLeadName).toBe('Shirley Smith')
    expect(json.split('Shirley').length - 1).toBe(1)
    expect(s.lessons[0].text).toContain('[name]')
    expect(s.totals).toEqual({ plannedCostCents: 3_000_000, actualCostCents: 2_860_000, plannedIncomeCents: 2_350_000, actualIncomeCents: 2_902_000 })
  })
  it('no totals when the viewer cannot see the budget', () => {
    expect(funderSummary({ ...PAGE, numbers: { ...NUMBERS, actualCostCents: null } }, names).totals).toBeNull()
  })
  it('scrubPeople matches whole words only', () => {
    expect(scrubPeople('Benjamin met Ben', ['Ben Carson'])).toBe('Benjamin met [name]')
  })
})

describe('viewing as someone', () => {
  it('turns every change off and hides the viewer’s own drafts', () => {
    const v = viewOnlyDebrief(PAGE)
    expect(v.canEditPlanLevel || v.canClose || v.canAsk || v.canAddLesson || v.canSetDetails || v.canReopen).toBe(false)
    expect(v.teams[0].canAnswer).toBe(false)
    expect(v.lessons[0].canEdit).toBe(false)
    expect(v.mine).toEqual({})
    expect(v.goals).toEqual(PAGE.goals)
  })
})

describe('section 6 note when the Save as template panel is not shown (QA F6)', () => {
  it('an admin before the event is over is told when; everyone else that an admin can', () => {
    expect(saveTemplateNote({ viewerIsAdmin: true, canSaveTemplate: false })).toBe('You can save this plan as a template once the event is over.')
    expect(saveTemplateNote({ viewerIsAdmin: false, canSaveTemplate: false })).toBe('An admin can save this plan as a template.')
  })
})
