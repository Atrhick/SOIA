import { beforeEach, describe, expect, it, vi } from 'vitest'

// In-memory people: Mia (15, coach Casey, parent Pat), Avery (adult ambassador), another coach, an admin.
const { state, db, authMock } = vi.hoisted(() => {
  const state = {
    session: null as null | { user: { id: string; role: string } },
    paused: [] as string[],
    ambassadors: [] as { userId: string; dateOfBirth: Date; parentUserId: string | null; coachUserId: string | null }[],
    users: [] as { id: string; role: string; extraRoles: string[]; status: string }[],
    channels: [] as { id: string; type: string; members: string[] }[],
    created: [] as unknown[],
  }
  const amb = (a: (typeof state.ambassadors)[number]) => ({
    userId: a.userId,
    dateOfBirth: a.dateOfBirth,
    parentUserId: a.parentUserId,
    parentFirstName: null,
    parentLastName: null,
    parentEmail: null,
    parentPhone: null,
    coach: a.coachUserId ? { userId: a.coachUserId } : null,
  })
  const db = {
    // Pause (Release 3): who is a paused coach.
    coachPath: { count: vi.fn(async ({ where }: { where: { coach: { userId: string } } }) => (state.paused.includes(where.coach.userId) ? 1 : 0)) },
    ambassador: {
      findMany: vi.fn(async ({ where }: { where: { userId: { in: string[] } } }) =>
        state.ambassadors.filter((a) => where.userId.in.includes(a.userId)).map(amb)),
    },
    user: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] }; status?: string } }) =>
        state.users
          .filter((u) => where.id.in.includes(u.id))
          .filter((u) => !where.status || u.status === where.status)
          .filter((u) => u.role === 'ADMIN' || u.extraRoles.includes('ADMIN'))
          .map((u) => ({ id: u.id }))),
    },
    collaborationChannel: {
      findFirst: vi.fn(async ({ where }: { where: { id?: string; members?: { some?: { userId: string } } } }) => {
        if (!where.id) return null // getOrCreateDirectMessage: no existing conversation
        const c = state.channels.find((ch) => ch.id === where.id)
        return c && c.members.includes(where.members!.some!.userId) ? { id: c.id, type: c.type } : null
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const c = state.channels.find((ch) => ch.id === where.id)
        return c ? { type: c.type, members: c.members.map((userId) => ({ userId })) } : null
      }),
      create: vi.fn(async ({ data }: { data: unknown }) => {
        state.created.push(data)
        return { id: 'new-dm' }
      }),
      update: vi.fn(async () => ({})),
    },
    channelPost: {
      create: vi.fn(async ({ data }: { data: { content: string; authorId: string } }) => {
        state.created.push(data)
        return { id: 'p1', content: data.content, authorId: data.authorId, createdAt: new Date() }
      }),
    },
  }
  return { state, db, authMock: vi.fn(async () => state.session) }
})

vi.mock('@/lib/auth', () => ({ auth: authMock }))
vi.mock('@/lib/prisma', () => ({ default: db, prisma: db }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/messaging/notify-message', () => ({
  notifyDirectMessage: vi.fn(async () => {}),
  markDirectMessageNoticesRead: vi.fn(async () => {}),
}))

import { getOrCreateDirectMessage, sendDirectMessage } from './collaboration'
import { MINOR_DM_OFF, MINOR_DM_REFUSED } from '@/lib/messaging/minor-dm'

const fifteen = new Date(new Date().getFullYear() - 15, 0, 15)
const twenty = new Date(new Date().getFullYear() - 20, 0, 15)
const as = (id: string, role: string) => (state.session = { user: { id, role } })

beforeEach(() => {
  state.ambassadors = [
    { userId: 'mia', dateOfBirth: fifteen, parentUserId: 'pat', coachUserId: 'casey' },
    { userId: 'avery', dateOfBirth: twenty, parentUserId: null, coachUserId: 'casey' },
  ]
  state.users = [
    { id: 'admin', role: 'ADMIN', extraRoles: [], status: 'ACTIVE' },
    { id: 'casey', role: 'COACH', extraRoles: [], status: 'ACTIVE' },
    { id: 'other-coach', role: 'COACH', extraRoles: [], status: 'ACTIVE' },
  ]
  state.channels = [
    { id: 'old-mia-avery', type: 'DIRECT_MESSAGE', members: ['mia', 'avery', 'pat'] },
    { id: 'mia-casey', type: 'DIRECT_MESSAGE', members: ['mia', 'casey', 'pat'] },
  ]
  state.created = []
  state.paused = []
})

describe('direct messages with an under-18 ambassador (server side)', () => {
  it('her coach and an admin may start a conversation with her', async () => {
    as('casey', 'COACH')
    expect(await getOrCreateDirectMessage('mia')).toMatchObject({ channelId: 'new-dm' })
    as('admin', 'ADMIN')
    expect(await getOrCreateDirectMessage('mia')).toMatchObject({ channelId: 'new-dm' })
  })

  it('another coach and an adult ambassador are refused, whatever their picker showed', async () => {
    as('other-coach', 'COACH')
    expect(await getOrCreateDirectMessage('mia')).toEqual({ error: MINOR_DM_REFUSED })
    as('avery', 'AMBASSADOR')
    expect(await getOrCreateDirectMessage('mia')).toEqual({ error: MINOR_DM_REFUSED })
    as('mia', 'AMBASSADOR')
    expect(await getOrCreateDirectMessage('avery')).toEqual({ error: MINOR_DM_REFUSED })
    expect(state.created).toEqual([])
  })

  it('an inactive admin is refused', async () => {
    state.users[0].status = 'INACTIVE'
    as('admin', 'ADMIN')
    expect(await getOrCreateDirectMessage('mia')).toEqual({ error: MINOR_DM_REFUSED })
  })

  it('refuses sending into an old conversation that breaks the rule, from either side', async () => {
    as('avery', 'AMBASSADOR')
    expect(await sendDirectMessage('old-mia-avery', 'hi')).toEqual({ error: MINOR_DM_OFF })
    as('mia', 'AMBASSADOR')
    expect(await sendDirectMessage('old-mia-avery', 'hi')).toEqual({ error: MINOR_DM_OFF })
    expect(state.created).toEqual([])
  })

  it('after a coach change the old coach can no longer send, straight away', async () => {
    as('casey', 'COACH')
    expect(await sendDirectMessage('mia-casey', 'hello')).toMatchObject({ success: true })
    state.ambassadors[0].coachUserId = 'other-coach'
    expect(await sendDirectMessage('mia-casey', 'hello again')).toEqual({ error: MINOR_DM_OFF })
  })
})

describe('a paused coach (Release 3)', () => {
  it("can't start or send direct messages, with the neutral words; unpaused they can", async () => {
    state.paused = ['casey']
    as('casey', 'COACH')
    expect(await getOrCreateDirectMessage('mia')).toEqual({ error: 'Your coaching is paused for now. Please get in touch with the team.' })
    expect(await sendDirectMessage('mia-casey', 'hello')).toEqual({ error: 'Your coaching is paused for now. Please get in touch with the team.' })
    state.paused = []
    expect(await getOrCreateDirectMessage('mia')).toMatchObject({ channelId: 'new-dm' })
  })
})
