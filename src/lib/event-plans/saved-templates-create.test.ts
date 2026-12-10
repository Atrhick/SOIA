import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SavedTemplateData } from './types'

// createPlanRecords with savedTemplateId: teams, tasks ("Last time: ..."), milestones, run-of-show draft rows,
// what-ifs, budget lines and EventPlan.templateId come from the saved template (SPEC P3-9).
const { db, saved } = vi.hoisted(() => {
  const saved: { id: string; kind: 'CONFERENCE'; data: SavedTemplateData } = {
    id: 'tpl1',
    kind: 'CONFERENCE',
    data: {
      v: 1,
      kind: 'CONFERENCE',
      teams: [
        { key: 'registration', name: 'Registration', owns: 'Check-in', doesntOwn: null, adultsOnly: false, handlesGuests: true, tasks: [{ title: 'Print badges', offset: -7, description: 'Use the template.', note: 'Print 10% more' }] },
        { key: 'budget', name: 'Budget', owns: null, doesntOwn: null, adultsOnly: true, handlesGuests: false, tasks: [{ title: 'Agree the budget', offset: -90, description: null, note: null }] },
      ],
      milestones: [{ name: 'Event day', offset: 0, teamKey: null, fixedKind: 'EVENT_DAY' }, { name: 'Badges ready', offset: -3, teamKey: 'registration' }],
      runOfShow: [{ dayOffset: -1, startTime: '17:00', minutes: 90, title: 'Set-up', place: null, notes: null, audiences: [], ownerTeamKey: 'registration' }],
      whatIfs: [{ situation: 'Fire alarm', response: 'Everyone out', deciderTeamKey: null, decider: 'SAFEGUARDING_LEAD' }],
      budgetLines: [{ kind: 'COST', name: 'Venue hire', teamKey: 'budget', isContingency: false, plannedCents: null }],
    },
  }
  let n = 0
  const db = {
    event: { findUnique: vi.fn(async () => ({ id: 'e2', name: 'Summit 2028', startDate: new Date('2028-03-10T09:00:00Z'), plan: null })) },
    project: { create: vi.fn(async () => ({ id: 'proj' })) },
    eventPlan: { create: vi.fn(async () => ({ id: 'P2' })) },
    planTeam: { create: vi.fn(async () => ({ id: `team${++n}` })) },
    task: { createMany: vi.fn(async () => ({})) },
    projectMilestone: { createMany: vi.fn(async () => ({})) },
    runOfShowItem: { createMany: vi.fn(async () => ({})) },
    planWhatIf: { createMany: vi.fn(async () => ({})) },
    planBudgetLine: { createMany: vi.fn(async () => ({})) },
    auditLog: { create: vi.fn(async () => ({})) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  }
  return { db, saved }
})

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('./safeguarding-server', () => ({ minorIdsAmong: vi.fn(async () => new Set()), syncPlanChannel: vi.fn(async () => ({ ok: true })) }))
vi.mock('./notify', () => ({ notifyAddedToTeam: vi.fn(async () => {}), notifyDateMoved: vi.fn(async () => {}) }))
vi.mock('./saved-templates-server', () => ({ listSavedTemplates: vi.fn(async () => []), savedTemplateForCreate: vi.fn(async () => saved) }))

import { createPlanRecords } from './server'
import { savedTemplateForCreate } from './saved-templates-server'

const data = <T,>(m: { mock: { calls: unknown[][] } }, i = 0) => (m.mock.calls[i][0] as { data: T }).data

beforeEach(() => vi.clearAllMocks())

describe('createPlanRecords from a saved template', () => {
  it('builds everything from the saved data and sets templateId', async () => {
    const r = await createPlanRecords({
      eventId: 'e2',
      kind: 'MEETING', // the template's kind wins
      eventLeadId: 'lead',
      safeguardingLeadId: 'sg',
      savedTemplateId: 'tpl1',
      createdById: 'admin',
      teams: [
        { key: 'registration', include: true, leadId: 'ben' },
        { key: 'budget', include: false, leadId: '' },
      ],
    })
    expect(r).toEqual({ planId: 'P2' })
    expect(savedTemplateForCreate).toHaveBeenCalledWith('tpl1', 'admin')
    expect(data<{ kind: string; templateId: string }>(db.eventPlan.create)).toMatchObject({ kind: 'CONFERENCE', templateId: 'tpl1' })
    expect(db.planTeam.create).toHaveBeenCalledTimes(1)
    expect(data<{ name: string; handlesGuests: boolean; doesntOwn: string | null }>(db.planTeam.create)).toMatchObject({ name: 'Registration', handlesGuests: true, doesntOwn: null })

    const tasks = data<{ title: string; description: string; dueDate: Date; assigneeId: string }[]>(db.task.createMany)
    expect(tasks).toEqual([
      expect.objectContaining({ title: 'Print badges', description: 'Use the template.\n\nLast time: Print 10% more', assigneeId: 'ben', dueOffsetDays: -7 }),
    ])
    expect(tasks[0].dueDate.toISOString().slice(0, 10)).toBe('2028-03-03')

    const ms = data<{ name: string; planTeamId: string | null }[]>(db.projectMilestone.createMany)
    expect(ms.map((m) => [m.name, m.planTeamId])).toEqual([['Event day', null], ['Badges ready', 'team1']])

    expect(data<unknown[]>(db.runOfShowItem.createMany)).toEqual([
      expect.objectContaining({ planId: 'P2', day: '2028-03-09', startTime: '17:00', ownerId: 'ben', title: 'Set-up' }),
    ])
    expect(data<unknown[]>(db.planWhatIf.createMany)).toEqual([expect.objectContaining({ planId: 'P2', deciderId: 'sg', situation: 'Fire alarm' })])
    // The Budget team was left out: its line stays, with no team, planned 0.
    expect(data<unknown[]>(db.planBudgetLine.createMany)).toEqual([
      expect.objectContaining({ planId: 'P2', name: 'Venue hire', teamId: null, plannedCents: 0, isContingency: false }),
    ])
    expect(JSON.parse(data<{ details: string }>(db.auditLog.create).details)).toMatchObject({ savedTemplateId: 'tpl1', kind: 'CONFERENCE' })
  })

  it('a built-in template makes no run-of-show rows, what-ifs or budget lines and no templateId', async () => {
    await createPlanRecords({ eventId: 'e2', kind: 'MEETING', eventLeadId: 'lead', safeguardingLeadId: null, createdById: 'admin', teams: [{ key: 'meeting', include: true, leadId: 'lead' }] })
    expect(savedTemplateForCreate).not.toHaveBeenCalled()
    expect(data<{ templateId: string | null; kind: string }>(db.eventPlan.create)).toMatchObject({ kind: 'MEETING', templateId: null })
    expect(db.runOfShowItem.createMany).not.toHaveBeenCalled()
    expect(db.planWhatIf.createMany).not.toHaveBeenCalled()
    expect(db.planBudgetLine.createMany).not.toHaveBeenCalled()
  })
})
