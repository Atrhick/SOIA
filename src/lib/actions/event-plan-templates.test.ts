import { beforeEach, describe, expect, it, vi } from 'vitest'
// Pause (Release 3) is tested in pause-policy.test.ts and collaboration-minor.test.ts; nobody here is paused.
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => null, pausedRefusalFor: async () => null }))

// saveAsTemplate / rename / archive: admins only, never while viewing as someone else, only after the event day,
// unique names, and what is stored is the scrubbed data.
const { state, db, loaded } = vi.hoisted(() => {
  const state = {
    session: null as null | { user: { id: string; role: string; isImpersonating?: boolean } },
    today: '2027-04-26',
    archived: false,
  }
  const loaded = () => ({
    planId: 'P1',
    eventName: 'Leadership Summit 2027',
    eventDay: '2027-04-24',
    today: state.today,
    archived: state.archived,
    debriefClosed: true,
    source: {
      kind: 'MEETING' as const,
      eventDay: '2027-04-24',
      eventLeadId: 'admin',
      safeguardingLeadId: null,
      teams: [{ id: 'tm', name: 'Meeting', owns: 'Agenda', doesntOwn: null, adultsOnly: false, handlesGuests: true, leadId: 'u_ben', sortOrder: 0 }],
      tasks: [{ id: 't1', title: 'Send the agenda to Ben Carson', description: 'ben@example.com', teamId: 'tm', dueOffsetDays: -3, dueDay: null, archived: false }],
      milestones: [],
      runOfShow: [],
      whatIfs: [],
      budgetLines: [{ kind: 'COST' as const, name: 'Room', teamId: 'tm', isContingency: false, plannedCents: 5000, contactId: null, sortOrder: 1, archived: false }],
      lessons: [],
      goals: [],
      people: [{ name: 'Ben Carson', email: 'ben@example.com' }],
    },
  })
  const db = {
    featureConfig: { findUnique: vi.fn(async () => ({ isEnabled: true })) },
    ambassador: { findMany: vi.fn(async () => []) },
    user: { findMany: vi.fn(async () => []) },
    eventPlan: {
      findUnique: vi.fn(async () => ({
        id: 'P1', eventLeadId: 'admin', safeguardingLeadId: null, archivedAt: null,
        event: { id: 'e1', name: 'x', startDate: new Date('2027-04-24T00:00:00Z'), location: null, coachUserId: null },
        teams: [],
      })),
    },
    planSavedTemplate: {
      findMany: vi.fn(async () => [] as { id: string; name: string }[]),
      findUnique: vi.fn(),
      create: vi.fn(async ({ data }: { data: { name: string } }) => ({ id: 'tpl1', name: data.name })),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    auditLog: { create: vi.fn(async (_args: unknown) => ({})) },
  }
  return { state, db, loaded }
})

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => state.session) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/event-plans/saved-templates-server', () => ({ loadPlanForTemplate: vi.fn(async () => loaded()) }))

import { archiveSavedTemplate, renameSavedTemplate, saveAsTemplate } from './event-plan-templates'

const savedRow = () => (db.planSavedTemplate.create.mock.calls[0] as unknown as [{ data: unknown }])[0].data

const input = { planId: 'P1', name: 'Meeting plan', keepAmounts: false, attachReport: false }

beforeEach(() => {
  vi.clearAllMocks()
  state.session = { user: { id: 'admin', role: 'ADMIN' } }
  state.today = '2027-04-26'
  state.archived = false
  db.planSavedTemplate.findMany.mockResolvedValue([])
})

describe('saveAsTemplate', () => {
  it('saves scrubbed data with counts and an audit row', async () => {
    const r = await saveAsTemplate(input)
    expect(r).toEqual({ ok: true, data: { templateId: 'tpl1', name: 'Meeting plan' } })
    const data = savedRow() as { data: unknown; teamCount: number; taskCount: number; fromPlanId: string }
    const json = JSON.stringify(data.data)
    expect(json).not.toMatch(/ben|carson|@/i)
    expect(json).toContain('"plannedCents":null')
    expect([data.teamCount, data.taskCount, data.fromPlanId]).toEqual([1, 1, 'P1'])
    expect(db.auditLog.create.mock.calls[0][0]).toMatchObject({ data: { action: 'TEMPLATE_SAVED', entityType: 'PlanSavedTemplate' } })
  })

  it('keeps planned amounts only when ticked', async () => {
    await saveAsTemplate({ ...input, keepAmounts: true })
    expect(JSON.stringify((savedRow() as { data: unknown }).data)).toContain('"plannedCents":5000')
  })

  it('refuses non-admins, view-as, and plans whose event day has not passed', async () => {
    state.session = { user: { id: 'coach', role: 'COACH' } }
    expect((await saveAsTemplate(input)).ok).toBe(false)
    state.session = { user: { id: 'admin', role: 'ADMIN', isImpersonating: true } }
    expect(await saveAsTemplate(input)).toEqual({ ok: false, error: 'Not available while viewing as another user' })
    state.session = { user: { id: 'admin', role: 'ADMIN' } }
    state.today = '2027-04-24'
    expect((await saveAsTemplate(input)).ok).toBe(false)
    state.archived = true
    expect((await saveAsTemplate(input)).ok).toBe(true)
    expect(db.planSavedTemplate.create).toHaveBeenCalledTimes(1)
  })

  it('refuses a name already used by a template that is not archived (any case)', async () => {
    db.planSavedTemplate.findMany.mockResolvedValue([{ id: 'other', name: 'meeting  PLAN' }])
    const r = await saveAsTemplate(input)
    expect(r.ok).toBe(false)
    expect(db.planSavedTemplate.create).not.toHaveBeenCalled()
  })

  it('refuses an empty name', async () => {
    expect(await saveAsTemplate({ ...input, name: '   ' })).toEqual({ ok: false, error: 'Give the template a name' })
  })
})

describe('rename and archive', () => {
  it('rename checks the name and audits', async () => {
    db.planSavedTemplate.findUnique.mockResolvedValue({ id: 'tpl1', name: 'Old', archivedAt: null })
    expect(await renameSavedTemplate({ templateId: 'tpl1', name: 'New name' })).toEqual({ ok: true })
    expect(db.planSavedTemplate.update).toHaveBeenCalledWith({ where: { id: 'tpl1' }, data: { name: 'New name' } })
    expect(db.auditLog.create.mock.calls[0][0]).toMatchObject({ data: { action: 'TEMPLATE_RENAMED' } })
  })
  it('archive is admin only and audited', async () => {
    state.session = { user: { id: 'admin', role: 'ADMIN', isImpersonating: true } }
    expect((await archiveSavedTemplate({ templateId: 'tpl1' })).ok).toBe(false)
    state.session = { user: { id: 'admin', role: 'ADMIN' } }
    expect(await archiveSavedTemplate({ templateId: 'tpl1' })).toEqual({ ok: true })
    expect(db.auditLog.create.mock.calls[0][0]).toMatchObject({ data: { action: 'TEMPLATE_ARCHIVED' } })
  })
})
