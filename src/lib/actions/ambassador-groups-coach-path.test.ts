import { beforeEach, describe, expect, it, vi } from 'vitest'
// Pause (Release 3) is tested in pause-policy.test.ts and collaboration-minor.test.ts; nobody here is paused.
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => null, pausedRefusalFor: async () => null }))

// Coach path, QA round 1 (B2): a coach who is catching up may start a group with, and add to a group,
// ambassadors who are already theirs. Refused after a NOT_CLEAR background check, and never for
// someone else's ambassador.
const { db, state } = vi.hoisted(() => {
  const state = { bg: null as string | null, own: ['a-own-1', 'a-own-2'], upserts: [] as string[], groupsMade: 0, hadGroups: 1, minor: [] as string[], readyCoaches: ['u-ready'], admins: ['u-admin'], made: null as null | Record<string, unknown>, groupSecond: null as string | null, role: 'COACH', changes: [] as unknown[], notices: [] as unknown[], updates: [] as unknown[], notClear: [] as string[], inactive: [] as string[] }
  const any = (): unknown => new Proxy({}, { get: () => vi.fn(async () => ({ id: 'x' })) })
  const db: Record<string, unknown> = {
    coachProfile: {
      findUnique: vi.fn(async (a: { where: { id?: string; userId?: string } }) => (a.where.userId ? { id: 'c1', userId: 'u-coach' } : { id: 'c1', userId: 'u-coach', coachPath: state.bg ? { bgStatus: state.bg } : null })),
      count: vi.fn(async (a: { where: { userId: string } }) => (state.readyCoaches.includes(a.where.userId) ? 1 : 0)),
    },
    user: {
      findUnique: vi.fn(async (a: { where: { id: string } }) => ({ id: a.where.id, status: state.inactive.includes(a.where.id) ? 'INACTIVE' : 'ACTIVE', role: state.admins.includes(a.where.id) ? 'ADMIN' : 'COACH', extraRoles: [] })),
      count: vi.fn(async (a: { where: { id: string } }) => (state.notClear.includes(a.where.id) ? 1 : 0)),
    },
    ambassador: {
      findMany: vi.fn(async (a: { where: { id: { in: string[] }; coachId: string } }) =>
        a.where.coachId === 'c1' ? a.where.id.in.filter((id) => state.own.includes(id)).map((id) => ({ id, userId: `u-${id}`, dateOfBirth: state.minor.includes(id) ? new Date('2013-01-01') : null, parentUserId: null, parentEmail: null })) : []),
    },
    ambassadorGroup: {
      count: vi.fn(async () => state.hadGroups),
      findUnique: vi.fn(async () => ({ id: 'g1', coachId: 'c1', channelId: null, secondAdultUserId: state.groupSecond, coach: { id: 'c1', userId: 'u-coach' } })),
      update: vi.fn(async (a: unknown) => { state.updates.push(a); return {} }),
      findUniqueOrThrow: vi.fn(async () => ({ id: 'g1', channelId: null, coach: { userId: 'u-coach' }, members: [], sessions: [] })),
    },
    auditLog: { create: vi.fn(async () => ({})) },
    ambassadorGroupMember: {
      findMany: vi.fn(async () => state.own.map((id) => ({ ambassador: { id, userId: `u-${id}`, dateOfBirth: state.minor.includes(id) ? new Date('2013-01-01') : null, parentUserId: null, parentEmail: null } }))),
      upsert: vi.fn(async (a: { create: { ambassadorId: string } }) => { state.upserts.push(a.create.ambassadorId); return {} }) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => {
      const tx = new Proxy({}, { get: (_t, model) => (model === 'ambassadorGroup' ? { create: vi.fn(async (a: { data: Record<string, unknown> }) => { state.groupsMade++; state.made = a.data; return { id: 'g-new' } }) } : any()) })
      return fn(tx)
    }),
  }
  return { db, state }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => (state.role === 'ADMIN' ? { user: { id: 'u-admin', role: 'ADMIN' } } : { user: { id: 'u-coach', role: 'COACH' } })) }))
vi.mock('@/lib/groups/second-adult-notify', () => ({ notifySecondAdult: vi.fn(async (...a: unknown[]) => { state.notices.push(a) }) }))
vi.mock('@/lib/groups/sync-server', async (orig) => ({
  ...(await orig<typeof import('@/lib/groups/sync-server')>()),
  syncGroupMembership: vi.fn(async () => {}),
  changeSecondAdult: vi.fn(async (...a: unknown[]) => { state.changes.push(a); return true }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { addGroupMembers, archiveGroup, createGroup, setGroupSecondAdult } from './ambassador-groups'

const form = (ambassadorIds: string[]) => ({ name: 'Tuesday group', meetingWeekday: 2, meetingTime: '18:00', timezone: 'America/Chicago', durationMin: 60, startDate: '2027-01-05', weeks: 2, ambassadorIds })

beforeEach(() => { state.bg = null; state.upserts.length = 0; state.groupsMade = 0; state.hadGroups = 1; state.minor = []; state.made = null; state.groupSecond = null; state.role = 'COACH'; state.changes = []; state.notices = []; state.updates = []; state.notClear = []; state.inactive = [] })

describe('groups while catching up', () => {
  it('a catching-up coach (no path row, not Ready) starts a group with their own ambassadors', async () => {
    expect(await createGroup(form(['a-own-1', 'a-own-2']))).toMatchObject({ success: true })
    expect(state.groupsMade).toBe(1)
  })
  it('and adds their own ambassador to a group', async () => {
    expect(await addGroupMembers('g1', ['a-own-1'])).toMatchObject({ success: true })
    expect(state.upserts).toEqual(['a-own-1'])
  })
  it('PENDING background check: still allowed', async () => {
    state.bg = 'PENDING'
    expect(await addGroupMembers('g1', ['a-own-2'])).toMatchObject({ success: true })
  })
  it("someone else's ambassador is refused, in both", async () => {
    expect(await createGroup(form(['a-own-1', 'a-other']))).toEqual({ error: 'You can only add your own ambassadors.' })
    expect(await addGroupMembers('g1', ['a-other'])).toEqual({ error: 'You can only add your own ambassadors.' })
    expect(state.groupsMade).toBe(0)
    expect(state.upserts).toEqual([])
  })
  it('NOT_CLEAR: both refused, nothing written, neutral words for the coach', async () => {
    state.bg = 'NOT_CLEAR'
    expect(await createGroup(form(['a-own-1']))).toEqual({ error: expect.stringMatching(/on hold/) })
    expect(await addGroupMembers('g1', ['a-own-1'])).toEqual({ error: expect.stringMatching(/on hold/) })
    expect(state.groupsMade).toBe(0)
    expect(state.upserts).toEqual([])
  })
})

describe('second adult on a new group (part 3)', () => {
  it("a coach's first group needs one: refused without, nothing written", async () => {
    state.hadGroups = 0
    expect(await createGroup(form(['a-own-1']))).toEqual({ error: 'Choose a second adult for this group.' })
    expect(state.groupsMade).toBe(0)
  })
  it('a group with an under-18 needs one, even for a coach who had groups', async () => {
    state.minor = ['a-own-1']
    expect(await createGroup(form(['a-own-1']))).toEqual({ error: 'Choose a second adult for this group.' })
    expect(state.groupsMade).toBe(0)
  })
  it('optional for other new groups', async () => {
    expect(await createGroup(form(['a-own-2']))).toMatchObject({ success: true })
    expect(state.made).toMatchObject({ secondAdultUserId: null })
  })
  it('a Ready coach or an admin is saved on the group', async () => {
    state.hadGroups = 0
    expect(await createGroup({ ...form(['a-own-1']), secondAdultUserId: 'u-ready' })).toMatchObject({ success: true })
    expect(state.made).toMatchObject({ secondAdultUserId: 'u-ready' })
    expect(await createGroup({ ...form(['a-own-1']), secondAdultUserId: 'u-admin' })).toMatchObject({ success: true })
  })
  it('the server refuses a coach who is not Ready, and the group’s own coach', async () => {
    state.minor = ['a-own-1']
    expect(await createGroup({ ...form(['a-own-1']), secondAdultUserId: 'u-not-ready' })).toEqual({ error: expect.stringMatching(/can’t be the second adult/) })
    expect(await createGroup({ ...form(['a-own-1']), secondAdultUserId: 'u-coach' })).toEqual({ error: expect.stringMatching(/can’t be the second adult/) })
    expect(state.groupsMade).toBe(0)
  })
})

describe('second adult after creation (QA on ea5ed90)', () => {
  it('adding an under-18 to a group with no second adult is refused, nothing written', async () => {
    state.minor = ['a-own-1']
    expect(await addGroupMembers('g1', ['a-own-1'])).toEqual({ error: 'Choose a second adult first. Anyone under 18 always has two adults in their group.' })
    expect(state.upserts).toEqual([])
  })
  it('allowed once the group has one; adults always allowed', async () => {
    state.minor = ['a-own-1']
    state.groupSecond = 'u-ready'
    expect(await addGroupMembers('g1', ['a-own-1'])).toMatchObject({ success: true })
    state.groupSecond = null
    expect(await addGroupMembers('g1', ['a-own-2'])).toMatchObject({ success: true })
  })
  it('bringing back an archived group with an under-18 needs a second adult first', async () => {
    state.minor = ['a-own-1']
    expect(await archiveGroup('g1', false)).toEqual({ error: expect.stringMatching(/Choose a second adult first/) })
    expect(state.updates).toEqual([])
    state.groupSecond = 'u-ready'
    expect(await archiveGroup('g1', false)).toMatchObject({ success: true })
  })
  it('the coach chooses one while there is none, and the chosen person is told', async () => {
    expect(await setGroupSecondAdult('g1', 'u-ready')).toMatchObject({ success: true })
    expect(state.changes).toEqual([['g1', null, 'u-ready']])
    expect(state.notices).toEqual([['g1', 'u-ready', null, true]])
  })
  it('once one is set, only admins change it; the old one is told too', async () => {
    state.groupSecond = 'u-ready'
    expect(await setGroupSecondAdult('g1', 'u-admin')).toEqual({ error: expect.stringMatching(/Only the admin team/) })
    expect(state.changes).toEqual([])
    state.role = 'ADMIN'
    expect(await setGroupSecondAdult('g1', 'u-admin')).toMatchObject({ success: true })
    expect(state.notices).toEqual([['g1', 'u-admin', 'u-ready', false]])
  })
  it('a NOT_CLEAR admin is refused', async () => {
    state.role = 'ADMIN'
    state.notClear = ['u-admin']
    expect(await setGroupSecondAdult('g1', 'u-admin')).toEqual({ error: expect.stringMatching(/can’t be the second adult/) })
    expect(state.changes).toEqual([])
  })
})

describe('a second adult who can no longer help (QA on d45c538)', () => {
  it('login off: an under-18 is refused, and the coach is told what to do, not why', async () => {
    state.minor = ['a-own-1']
    state.groupSecond = 'u-ready'
    state.inactive = ['u-ready']
    const r = await addGroupMembers('g1', ['a-own-1'])
    expect(r).toEqual({ error: "Your group's second adult can't help right now. Ask our team to choose a new one, then add anyone under 18." })
    expect(state.upserts).toEqual([])
    expect(await archiveGroup('g1', false)).toEqual({ error: expect.stringMatching(/can't help right now/) })
    expect(state.updates).toEqual([])
  })
  it('an adult can still be added', async () => {
    state.groupSecond = 'u-ready'
    state.inactive = ['u-ready']
    expect(await addGroupMembers('g1', ['a-own-2'])).toMatchObject({ success: true })
  })
})
