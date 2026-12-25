import { beforeEach, describe, expect, it, vi } from 'vitest'

// Coach path, QA round 1 (B2): a coach who is catching up may start a group with, and add to a group,
// ambassadors who are already theirs. Refused after a NOT_CLEAR background check, and never for
// someone else's ambassador.
const { db, state } = vi.hoisted(() => {
  const state = { bg: null as string | null, own: ['a-own-1', 'a-own-2'], upserts: [] as string[], groupsMade: 0 }
  const any = (): unknown => new Proxy({}, { get: () => vi.fn(async () => ({ id: 'x' })) })
  const db: Record<string, unknown> = {
    coachProfile: {
      findUnique: vi.fn(async (a: { where: { id?: string; userId?: string } }) => (a.where.userId ? { id: 'c1', userId: 'u-coach' } : { id: 'c1', userId: 'u-coach', coachPath: state.bg ? { bgStatus: state.bg } : null })),
    },
    ambassador: {
      findMany: vi.fn(async (a: { where: { id: { in: string[] }; coachId: string } }) =>
        a.where.coachId === 'c1' ? a.where.id.in.filter((id) => state.own.includes(id)).map((id) => ({ id, userId: `u-${id}`, dateOfBirth: null, parentUserId: null, parentEmail: null })) : []),
    },
    ambassadorGroup: {
      findUnique: vi.fn(async () => ({ id: 'g1', coachId: 'c1', channelId: null, coach: { id: 'c1', userId: 'u-coach' } })),
      findUniqueOrThrow: vi.fn(async () => ({ id: 'g1', channelId: null, coach: { userId: 'u-coach' }, members: [], sessions: [] })),
    },
    ambassadorGroupMember: { upsert: vi.fn(async (a: { create: { ambassadorId: string } }) => { state.upserts.push(a.create.ambassadorId); return {} }) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => {
      const tx = new Proxy({}, { get: (_t, model) => (model === 'ambassadorGroup' ? { create: vi.fn(async () => { state.groupsMade++; return { id: 'g-new' } }) } : any()) })
      return fn(tx)
    }),
  }
  return { db, state }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u-coach', role: 'COACH' } })) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { addGroupMembers, createGroup } from './ambassador-groups'

const form = (ambassadorIds: string[]) => ({ name: 'Tuesday group', meetingWeekday: 2, meetingTime: '18:00', timezone: 'America/Chicago', durationMin: 60, startDate: '2027-01-05', weeks: 2, ambassadorIds })

beforeEach(() => { state.bg = null; state.upserts.length = 0; state.groupsMade = 0 })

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
