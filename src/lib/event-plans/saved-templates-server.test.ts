import { beforeEach, describe, expect, it, vi } from 'vitest'

// loadPlanForTemplate (SPEC P3-9) on an ARCHIVED plan (QA N2): archivePlan stamps the plan and its open tasks with
// one timestamp, so those tasks still go into the template; tasks archived earlier ("closed as not needed") don't.
// Also (QA N6): under-18 team members and guests are marked `minor` for the scrubber.
const { db, state } = vi.hoisted(() => {
  const PLAN_ARCHIVED = new Date('2027-05-02T15:04:05.123Z')
  const state = { planArchivedAt: PLAN_ARCHIVED as Date | null, minors: new Set<string>() }
  const task = (id: string, title: string, archivedAt: Date | null) => ({
    id, title, description: null, planTeamId: 'tm', dueOffsetDays: -3, dueDate: null, archivedAt,
    assigneeId: null, createdById: 'admin', assignedById: null, waitingOnUserId: null,
  })
  const db = {
    eventPlan: {
      findUnique: vi.fn(async () => ({
        id: 'P1', projectId: 'proj', kind: 'MEETING', timeZone: 'America/Chicago', archivedAt: state.planArchivedAt,
        eventLeadId: 'admin', safeguardingLeadId: null, budgetApproverId: null, runOfShowLockedById: null, createdById: 'admin',
        signupApprovedById: null, firstAidName: null, firstAidPhone: null,
        event: { name: 'Summit', startDate: new Date('2027-04-24T00:00:00Z') },
        teams: [{
          id: 'tm', name: 'Meeting', owns: null, doesntOwn: null, adultsOnly: false, handlesGuests: true, leadId: 'admin', statusSetById: null,
          members: [{ userId: 'kid', supervisorId: 'admin', consentRecordedById: null }],
        }],
        contacts: [],
        budgetLines: [
          { kind: 'COST', name: 'Room', teamId: 'tm', isContingency: false, plannedCents: 1, contactId: null, sortOrder: 1, ownerId: null, archivedAt: state.planArchivedAt },
          { kind: 'COST', name: 'Old line', teamId: 'tm', isContingency: false, plannedCents: 1, contactId: null, sortOrder: 2, ownerId: null, archivedAt: new Date('2027-03-01T00:00:00Z') },
        ],
        runOfShow: [
          { day: '2027-04-24', startTime: '09:00', minutes: 30, title: 'Welcome', place: null, notes: null, audiences: [], ownerId: null, sortOrder: 1, archivedAt: state.planArchivedAt },
          { day: '2027-04-24', startTime: '10:00', minutes: 30, title: 'Cut row', place: null, notes: null, audiences: [], ownerId: null, sortOrder: 2, archivedAt: new Date('2027-04-20T00:00:00Z') },
        ],
        whatIfs: [],
        lessons: [],
        debrief: null,
        decisions: [],
        guests: [
          { firstName: 'Hope', lastName: 'Diaz', isMinor: true, email: null, phone: null, parentName: 'Ana Diaz', parentEmail: 'ana@example.com', parentPhone: null, pickupName: null, pickupPhone: null },
          { firstName: 'Mark', lastName: 'Osei', isMinor: false, email: 'mark@example.com', phone: null, parentName: null, parentEmail: null, parentPhone: null, pickupName: null, pickupPhone: null },
        ],
      })),
    },
    task: {
      findMany: vi.fn(async () => [
        task('t_open', 'Send the agenda', state.planArchivedAt), // archived WITH the plan
        task('t_done', 'Book the room', state.planArchivedAt), // archived WITH the plan
        task('t_closed', 'Old idea', new Date('2027-04-01T10:00:00Z')), // closed as not needed earlier
        task('t_near', 'Closed a second before', state.planArchivedAt ? new Date(state.planArchivedAt.getTime() - 1000) : new Date()),
      ]),
    },
    projectMilestone: { findMany: vi.fn(async () => []) },
    user: {
      findMany: vi.fn(async () => [
        { id: 'admin', email: 'admin@example.com', coachProfile: null, associateProfile: null, ambassadorProfile: null },
        { id: 'kid', email: 'kid@example.com', coachProfile: null, associateProfile: null, ambassadorProfile: { firstName: 'Will', lastName: 'Lock', phone: null, parentFirstName: null, parentLastName: null, parentEmail: null, parentPhone: null } },
      ]),
    },
  }
  return { db, state }
})

vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('./safeguarding-server', () => ({ minorIdsAmong: vi.fn(async () => state.minors) }))

import { loadPlanForTemplate } from './saved-templates-server'
import { buildTemplateFromPlan, makeScrubber, NAME_MARK } from './saved-templates'

beforeEach(() => {
  state.planArchivedAt = new Date('2027-05-02T15:04:05.123Z')
  state.minors = new Set(['kid'])
})

describe('loadPlanForTemplate on an archived plan (QA N2)', () => {
  it('keeps the tasks archived together with the plan, and leaves out those archived before', async () => {
    const loaded = (await loadPlanForTemplate('P1'))!
    expect(loaded.archived).toBe(true)
    const archived = Object.fromEntries(loaded.source.tasks.map((t) => [t.id, t.archived]))
    expect(archived).toEqual({ t_open: false, t_done: false, t_closed: true, t_near: true })
    const built = buildTemplateFromPlan(loaded.source, { keepAmounts: false, attachReport: false })
    expect(built.counts.tasks).toBe(2)
    expect(built.data.teams[0].tasks.map((t) => t.title)).toEqual(['Send the agenda', 'Book the room'])
  })

  it('run-of-show rows and budget lines follow the same rule', async () => {
    const loaded = (await loadPlanForTemplate('P1'))!
    expect(loaded.source.runOfShow.map((r) => r.archived)).toEqual([false, true])
    expect(loaded.source.budgetLines.map((l) => l.archived)).toEqual([false, true])
  })

  it('a plan that is not archived still leaves out every archived task', async () => {
    state.planArchivedAt = null
    const loaded = (await loadPlanForTemplate('P1'))!
    expect(loaded.source.tasks.every((t) => t.archived === (t.id === 't_closed' || t.id === 't_near'))).toBe(true)
  })
})

describe('loadPlanForTemplate marks under-18s for the scrubber (QA N6)', () => {
  it('team members and guests under 18 are `minor`; adults are not', async () => {
    const { people } = (await loadPlanForTemplate('P1'))!.source
    expect(people.find((p) => p.name?.startsWith('Will'))?.minor).toBe(true)
    expect(people.find((p) => p.name?.startsWith('Hope'))?.minor).toBe(true)
    expect(people.find((p) => p.name?.startsWith('Mark'))?.minor).toBeFalsy()
    const scrub = makeScrubber(people)
    expect(scrub('Will and Hope hand out badges; Mark counts')).toBe(`${NAME_MARK} and ${NAME_MARK} hand out badges; Mark counts`)
    expect(scrub('Lock the run of show')).toBe('Lock the run of show')
  })
})
