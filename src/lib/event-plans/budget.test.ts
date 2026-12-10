import { describe, expect, it } from 'vitest'
import {
  MAX_CENTS, approvalDecisionText, budgetTotals, canDecideRequest, canEditAnyLine, canSeeLine, canSetApprover, costLineStatus, formatMoney,
  costStatusWords, eventLengthWords, statusCounts, withWeekdays,
  myTeamIdsOf, seesFullBudget,
  incomeStatus, incomeType, lineBar, lineEditScope, needsApproval, parseMoney, resolveApprover, teamsForNewLines, type MoneyLine,
} from './budget'

const $ = (dollars: number) => dollars * 100
const cost = (planned: number, committed: number, spent: number, isContingency = false): MoneyLine => ({
  kind: 'COST', plannedCents: $(planned), committedCents: $(committed), spentCents: $(spent), isContingency,
})
const income = (planned: number, received: number): MoneyLine => ({
  kind: 'INCOME', plannedCents: $(planned), committedCents: 0, spentCents: $(received), isContingency: false,
})

// The mock-up's lines (Budget.dc.html): costs $30,000, income $23,500.
const SAMPLE: MoneyLine[] = [
  cost(9000, 9000, 0), // Venue hire (the +$500 is a pending request, not yet committed)
  cost(4000, 0, 0),
  cost(6500, 6500, 1500),
  cost(1500, 1000, 0),
  cost(3500, 2000, 0),
  cost(1000, 1200, 1200),
  cost(1500, 0, 0),
  cost(3000, 0, 0, true),
  income(10000, 10000),
  income(7500, 0),
  income(5000, 2500),
  income(0, 0),
  income(1000, 300),
  income(0, 0),
]

describe('formatMoney / parseMoney', () => {
  it('formats whole dollars, cents, negatives and signs', () => {
    expect(formatMoney(150000)).toBe('$1,500')
    expect(formatMoney(150050)).toBe('$1,500.50')
    expect(formatMoney(0)).toBe('$0')
    expect(formatMoney(-650000)).toBe('−$6,500')
    expect(formatMoney(50000, { sign: true })).toBe('+$500')
  })
  it('parses typed amounts to cents', () => {
    expect(parseMoney('1,500')).toBe(150000)
    expect(parseMoney('$1500.5')).toBe(150050)
    expect(parseMoney('')).toBe(0)
    expect(parseMoney('-5')).toBeNull()
    expect(parseMoney('1.234')).toBeNull()
    expect(parseMoney('abc')).toBeNull()
    expect(parseMoney('10000000')).toBe(MAX_CENTS)
    expect(parseMoney('10000000.01')).toBeNull()
  })
})

describe('budgetTotals', () => {
  it('adds up the sample to the canonical figures', () => {
    const t = budgetTotals(SAMPLE)
    expect(t.plannedCents).toBe($(30000))
    expect(t.contingencyCents).toBe($(3000))
    expect(t.contingencyPct).toBe(10) // 3,000 of 30,000
    expect(t.committedCents).toBe($(19700))
    expect(t.spentCents).toBe($(2700))
    expect(t.incomeExpectedCents).toBe($(23500))
    expect(t.incomeReceivedCents).toBe($(12800))
    expect(t.balanceCents).toBe($(-6500))
    expect(t.cashTodayCents).toBe($(10100))
    expect(t.spentPct).toBe(9)
    expect(t.costLines).toBe(8)
  })
  it('is all zeros with no lines (no divide by zero)', () => {
    const t = budgetTotals([])
    expect(t.balanceCents).toBe(0)
    expect(t.committedPct).toBe(0)
    expect(t.receivedPct).toBe(0)
  })
})

describe('costLineStatus', () => {
  it('Over plan when committed is above planned, with the amount', () => {
    expect(costLineStatus({ plannedCents: $(1000), committedCents: $(1200) })).toMatchObject({ status: 'OVER_PLAN', overByCents: $(200) })
  })
  it('Waiting for OK (not Over plan) when only a pending request goes above planned', () => {
    // Venue hire: committed $9,000 = plan, a request for $9,500 waits for the approver.
    const venue = costLineStatus({ plannedCents: $(9000), committedCents: $(9000), pendingCommittedCents: $(9500) })
    expect(venue).toMatchObject({ status: 'WAITING', overByCents: $(500) })
    expect(costStatusWords(venue.status, venue.overByCents)).toBe('Waiting for OK · +$500 asked')
    // Waiting wins over "At risk" for a line just under its plan.
    expect(costLineStatus({ plannedCents: $(1000), committedCents: $(950), pendingCommittedCents: $(1100) }).status).toBe('WAITING')
    // A pending figure within the plan changes nothing.
    expect(costLineStatus({ plannedCents: $(1000), committedCents: $(500), pendingCommittedCents: $(800) }).status).toBe('ON_PLAN')
  })
  it('Over plan (by what is committed) when an approved overrun also has a further request waiting', () => {
    expect(costLineStatus({ plannedCents: $(1000), committedCents: $(1200), pendingCommittedCents: $(1500) })).toMatchObject({
      status: 'OVER_PLAN',
      overByCents: $(200),
    })
    expect(costStatusWords('OVER_PLAN', $(200))).toBe('Over plan +$200')
    expect(costStatusWords('ON_PLAN', 0)).toBe('On plan')
  })
  it('a pending request is not counted as over plan in the totals', () => {
    const lines = [
      costLineStatus({ plannedCents: $(9000), committedCents: $(9000), pendingCommittedCents: $(9500) }), // Venue hire
      costLineStatus({ plannedCents: $(1000), committedCents: $(1200) }), // T-shirts, approved
      costLineStatus({ plannedCents: $(4000), committedCents: 0, overdueTaskTitle: 'Book the AV supplier' }),
      costLineStatus({ plannedCents: $(6500), committedCents: $(6500) }),
    ]
    expect(statusCounts(lines)).toEqual({ over: 1, atRisk: 1, waiting: 1 })
  })
  it('At risk above 90% but under the plan', () => {
    expect(costLineStatus({ plannedCents: $(1000), committedCents: $(950) }).status).toBe('AT_RISK')
    expect(costLineStatus({ plannedCents: $(1000), committedCents: $(900) }).status).toBe('ON_PLAN')
  })
  it('On plan when committed exactly at plan', () => {
    expect(costLineStatus({ plannedCents: $(6500), committedCents: $(6500) }).status).toBe('ON_PLAN')
  })
  it('At risk with nothing committed and an overdue task; never for contingency', () => {
    expect(costLineStatus({ plannedCents: $(4000), committedCents: 0, overdueTaskTitle: 'Book the AV supplier' })).toMatchObject({
      status: 'AT_RISK',
      reason: 'Nothing committed yet · "Book the AV supplier" is overdue',
    })
    expect(costLineStatus({ plannedCents: $(3000), committedCents: 0, isContingency: true, overdueTaskTitle: 'x' }).status).toBe('ON_PLAN')
    expect(costLineStatus({ plannedCents: $(4000), committedCents: $(100), overdueTaskTitle: 'x' }).status).toBe('ON_PLAN')
  })
})

describe('income', () => {
  it('works out the type', () => {
    expect(incomeType({ contactId: 'c1', name: 'Valley Credit Union', teamName: null })).toBe('SPONSOR')
    expect(incomeType({ contactId: null, name: 'Valley Credit Union', teamName: 'Sponsors & fundraising' })).toBe('SPONSOR')
    expect(incomeType({ contactId: null, name: 'Adult tickets', teamName: null })).toBe('TICKETS')
    expect(incomeType({ contactId: null, name: 'Under-18 places', teamName: 'Budget' })).toBe('TICKETS')
    expect(incomeType({ contactId: null, name: 'Bake sale', teamName: 'Budget' })).toBe('OTHER')
  })
  it('works out the status', () => {
    expect(incomeStatus({ plannedCents: $(10000), receivedCents: $(10000), type: 'SPONSOR' })).toBe('RECEIVED')
    expect(incomeStatus({ plannedCents: $(5000), receivedCents: $(2500), type: 'SPONSOR' })).toBe('PART_RECEIVED')
    expect(incomeStatus({ plannedCents: $(7500), receivedCents: 0, type: 'SPONSOR' })).toBe('PLEDGED')
    expect(incomeStatus({ plannedCents: 0, receivedCents: 0, type: 'SPONSOR' })).toBe('INVITED')
    expect(incomeStatus({ plannedCents: 0, receivedCents: 0, type: 'TICKETS' })).toBe('NONE')
    expect(incomeStatus({ plannedCents: 0, receivedCents: $(50), type: 'OTHER' })).toBe('RECEIVED')
  })
})

describe('needsApproval', () => {
  const base = { plannedCents: $(9000), currentCommittedCents: $(9000), canApprove: false }
  it('raising above the plan needs approval', () => {
    expect(needsApproval({ ...base, newCommittedCents: $(9500) })).toBe(true)
  })
  it('up to the plan, or lowering, does not', () => {
    expect(needsApproval({ ...base, currentCommittedCents: $(5000), newCommittedCents: $(9000) })).toBe(false)
    expect(needsApproval({ ...base, currentCommittedCents: $(9500), newCommittedCents: $(9200) })).toBe(false)
  })
  it('raising further on a line already over needs approval again', () => {
    expect(needsApproval({ ...base, currentCommittedCents: $(9500), newCommittedCents: $(9600) })).toBe(true)
  })
  it('the approver, admin or event lead do not need to ask', () => {
    expect(needsApproval({ ...base, canApprove: true, newCommittedCents: $(12000) })).toBe(false)
  })
})

describe('resolveApprover', () => {
  const teams = [{ name: 'Venue & logistics', leadId: 'julio' }, { name: ' budget ', leadId: 'lina' }]
  it('uses the set approver first', () => {
    expect(resolveApprover({ budgetApproverId: 'sam', eventLeadId: 'shirley', teams, minorIds: [] })).toEqual({ userId: 'sam', source: 'SET' })
  })
  it('then the Budget team lead', () => {
    expect(resolveApprover({ budgetApproverId: null, eventLeadId: 'shirley', teams, minorIds: [] })).toEqual({ userId: 'lina', source: 'BUDGET_LEAD' })
  })
  it('then the event lead', () => {
    expect(resolveApprover({ budgetApproverId: null, eventLeadId: 'shirley', teams: teams.slice(0, 1), minorIds: [] })).toEqual({
      userId: 'shirley',
      source: 'EVENT_LEAD',
    })
  })
  it('never an under-18', () => {
    expect(resolveApprover({ budgetApproverId: 'mia', eventLeadId: 'shirley', teams, minorIds: ['mia', 'lina'] })).toEqual({
      userId: 'shirley',
      source: 'EVENT_LEAD',
    })
  })
})

describe('permissions', () => {
  it('admin, event lead and approver edit any line', () => {
    expect(canEditAnyLine('ADMIN', 'a', 'x')).toBe(true)
    expect(canEditAnyLine('EVENT_LEAD', 'a', 'x')).toBe(true)
    expect(canEditAnyLine('MEMBER', 'x', 'x')).toBe(true)
    expect(canEditAnyLine('TEAM_LEAD', 'a', 'x')).toBe(false)
    expect(canEditAnyLine('MINOR', 'x', 'x')).toBe(false)
  })
  it('owners and the team lead edit amounts only; others nothing', () => {
    const line = { ownerId: 'julio', teamLeadId: 'lead' }
    expect(lineEditScope({ role: 'MEMBER', viewerId: 'julio', approverId: 'lina', line })).toBe('AMOUNTS')
    expect(lineEditScope({ role: 'TEAM_LEAD', viewerId: 'lead', approverId: 'lina', line })).toBe('AMOUNTS')
    expect(lineEditScope({ role: 'MEMBER', viewerId: 'sam', approverId: 'lina', line })).toBe('NONE')
    expect(lineEditScope({ role: 'TEAM_LEAD', viewerId: 'lina', approverId: 'lina', line })).toBe('ALL')
    expect(lineEditScope({ role: 'MINOR', viewerId: 'julio', approverId: 'lina', line })).toBe('NONE')
  })
  it('team leads add lines for their own teams', () => {
    const teams = [{ id: 't1', leadId: 'a' }, { id: 't2', leadId: 'b' }]
    expect(teamsForNewLines({ role: 'TEAM_LEAD', viewerId: 'a', approverId: 'z', teams }).map((t) => t.id)).toEqual(['t1'])
    expect(teamsForNewLines({ role: 'EVENT_LEAD', viewerId: 'e', approverId: 'z', teams })).toHaveLength(2)
    expect(teamsForNewLines({ role: 'MEMBER', viewerId: 'm', approverId: 'z', teams })).toHaveLength(0)
  })
  it('approver or admin decide; admin or event lead set the approver', () => {
    expect(canDecideRequest('ADMIN', 'a', 'lina')).toBe(true)
    expect(canDecideRequest('TEAM_LEAD', 'lina', 'lina')).toBe(true)
    expect(canDecideRequest('EVENT_LEAD', 'shirley', 'lina')).toBe(false)
    expect(canSetApprover('EVENT_LEAD')).toBe(true)
    expect(canSetApprover('TEAM_LEAD')).toBe(false)
  })
})

describe('approvalDecisionText and lineBar', () => {
  it('writes the decision', () => {
    expect(approvalDecisionText('Venue hire', $(9000), $(9500))).toBe('Approved +$500 over plan for Venue hire')
  })
  it('puts the plan mark at 80% and shows the overrun', () => {
    expect(lineBar({ plannedCents: $(9000), committedCents: $(9500), spentCents: 0 })).toEqual({ planAt: 80, committed: 80, spent: 0, over: 4.4 })
    expect(lineBar({ plannedCents: 0, committedCents: 0, spentCents: 0 }).planAt).toBe(0)
  })
})

describe('who sees which lines', () => {
  const teams = [
    { id: 'venue', leadId: 'lead-v', members: [{ userId: 'mem-v' }] },
    { id: 'av', leadId: 'lead-a', members: [{ userId: 'mem-a' }] },
    { id: 'sponsors', leadId: 'lead-s', members: [] },
  ]
  const lines = [
    { kind: 'COST' as const, teamId: 'venue', ownerId: 'lead-v' },
    { kind: 'COST' as const, teamId: 'av', ownerId: null },
    { kind: 'COST' as const, teamId: null, ownerId: null }, // plan-wide (contingency)
    { kind: 'INCOME' as const, teamId: 'sponsors', ownerId: 'lead-s' },
    { kind: 'INCOME' as const, teamId: 'venue', ownerId: null }, // income sitting with a member's team: still hidden
    { kind: 'INCOME' as const, teamId: 'sponsors', ownerId: 'mem-a' }, // an income line the member owns
  ]

  it('admins, the event lead, the approver and every team lead see the whole budget', () => {
    const base = { viewerId: 'x', approverId: 'appr', teams }
    expect(seesFullBudget({ ...base, role: 'ADMIN' })).toBe(true)
    expect(seesFullBudget({ ...base, role: 'EVENT_LEAD' })).toBe(true)
    expect(seesFullBudget({ ...base, role: 'TEAM_LEAD' })).toBe(true)
    expect(seesFullBudget({ ...base, role: 'MEMBER', viewerId: 'appr' })).toBe(true)
    // A safeguarding lead who also leads a team is a team lead here.
    expect(seesFullBudget({ ...base, role: 'SAFEGUARDING_LEAD', viewerId: 'lead-a' })).toBe(true)
  })

  it('other adults and under-18s do not', () => {
    const base = { approverId: 'appr', teams }
    expect(seesFullBudget({ ...base, role: 'MEMBER', viewerId: 'mem-v' })).toBe(false)
    expect(seesFullBudget({ ...base, role: 'SAFEGUARDING_LEAD', viewerId: 'sg' })).toBe(false)
    expect(seesFullBudget({ ...base, role: 'MINOR', viewerId: 'appr' })).toBe(false)
  })

  it('a member sees their own team’s cost lines and lines they own, nothing else', () => {
    const seen = (viewerId: string) =>
      lines.map((line) => canSeeLine({ full: false, viewerId, myTeamIds: myTeamIdsOf(viewerId, teams), line }))
    expect(seen('mem-v')).toEqual([true, false, false, false, false, false])
    expect(seen('mem-a')).toEqual([false, true, false, false, false, true])
    expect(seen('sg')).toEqual([false, false, false, false, false, false])
  })

  it('a full viewer sees every line', () => {
    expect(lines.every((line) => canSeeLine({ full: true, viewerId: 'lead-v', myTeamIds: [], line }))).toBe(true)
  })

  it('myTeamIdsOf counts teams led and teams joined', () => {
    expect(myTeamIdsOf('lead-v', teams)).toEqual(['venue'])
    expect(myTeamIdsOf('mem-a', teams)).toEqual(['av'])
    expect(myTeamIdsOf('nobody', teams)).toEqual([])
  })

  it('totals stay whole-plan when a viewer sees only some lines', () => {
    // The loader computes totals from every line, then filters what it sends: the sample's figures stay put.
    const t = budgetTotals(SAMPLE)
    expect(t.plannedCents).toBe($(30000))
    expect(t.incomeExpectedCents).toBe($(23500))
    expect(t.balanceCents).toBe($(-6500))
  })
})

describe('withWeekdays', () => {
  it('adds the weekday to bare dates, picking the nearest year', () => {
    expect(withWeekdays('Rest due 31 Jan', '2026-12-09')).toBe('Rest due Sun 31 Jan')
    expect(withWeekdays('was due 5 Dec', '2026-12-09')).toBe('was due Sat 5 Dec')
    expect(withWeekdays('Revised quote due 11 Dec · paid 2 Dec', '2026-12-09')).toBe('Revised quote due Fri 11 Dec · paid Wed 2 Dec')
  })
  it('leaves dates that already have a weekday or a year, and other text, alone', () => {
    expect(withWeekdays('package goes out by Sun 20 Dec', '2026-12-09')).toBe('package goes out by Sun 20 Dec')
    expect(withWeekdays('due 31 Jan 2027', '2026-12-09')).toBe('due 31 Jan 2027')
    expect(withWeekdays('$25 each · about 40 adults · 12 sold', '2026-12-09')).toBe('$25 each · about 40 adults · 12 sold')
    expect(withWeekdays('31 January', '2026-12-09')).toBe('31 January')
    expect(withWeekdays('due 30 Feb', '2026-12-09')).toBe('due 30 Feb')
  })
})

describe('eventLengthWords', () => {
  it('counts the days from the start and end dates', () => {
    expect(eventLengthWords('CONFERENCE', '2027-04-24', null)).toBe('One-day conference')
    expect(eventLengthWords('CONFERENCE', '2027-04-24', '2027-04-24')).toBe('One-day conference')
    expect(eventLengthWords('MEETING', '2027-04-24', '2027-04-26')).toBe('Three-day meeting')
    expect(eventLengthWords('BLANK', '2027-04-24', '2027-04-25')).toBe('Two-day event')
  })
})
