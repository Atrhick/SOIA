import { beforeEach, describe, expect, it, vi } from 'vitest'

// Channel access on meeting links and reactions, and an under-18's email in a channel's @mention list
// (QA 2026-12-10). People: Mia (15, coach Casey), Avery (adult ambassador), Casey (coach), Jane (admin).
// Channels: "plan" (private, adults only: Avery, Casey) and "team" (private: Mia, Avery, Casey).
const { state, db, authMock } = vi.hoisted(() => {
  const state = {
    session: null as null | { user: { id: string; role: string } },
    channels: [] as { id: string; type: string; allowedRoles: string[]; members: string[] }[],
    posts: [] as { id: string; channelId: string; authorId: string }[],
  }
  const fifteen = new Date(new Date().getFullYear() - 15, 0, 15)
  const USERS = [
    { id: 'mia', email: 'mia@example.com', role: 'AMBASSADOR', ambassadorProfile: { firstName: 'Mia', lastName: 'Minor' } },
    { id: 'avery', email: 'avery@example.com', role: 'AMBASSADOR', ambassadorProfile: { firstName: 'Avery', lastName: 'Adult' } },
    { id: 'casey', email: 'casey@example.com', role: 'COACH', coachProfile: { firstName: 'Casey', lastName: 'Coach' } },
    { id: 'jane', email: 'jane@example.com', role: 'ADMIN' },
    { id: 'sam', email: 'sam@example.com', role: 'COACH', coachProfile: { firstName: 'Sam', lastName: 'Second' } },
    { id: 'pat', email: 'pat@example.com', role: 'PARENT' },
  ]
  const db = {
    coachPath: { count: vi.fn(async () => 0) },
    ambassador: {
      findMany: vi.fn(async ({ where }: { where: { userId?: { in: string[] }; parentUserId?: { in: string[] } } }) =>
        where.parentUserId
          ? (where.parentUserId.in.includes('pat') ? [{ parentUserId: 'pat', userId: 'mia', firstName: 'Mia', parentFirstName: null, parentLastName: null }] : [])
          : where.userId!.in.includes('mia')
          ? [{ userId: 'mia', dateOfBirth: fifteen, parentUserId: null, parentFirstName: null, parentLastName: null, parentEmail: null, parentPhone: null, coach: { userId: 'casey' } }]
          : []),
    },
    user: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => USERS.filter((u) => where.id.in.includes(u.id))),
    },
    ambassadorGroup: { findFirst: vi.fn(async ({ where }: { where: { channelId: string } }) => (where.channelId === 'group' ? { coach: { userId: 'casey' } } : null)) },
    collaborationChannel: {
      findUnique: vi.fn(async ({ where, include }: { where: { id: string }; include?: { members?: boolean } }) => {
        const c = state.channels.find((ch) => ch.id === where.id)
        if (!c) return null
        return include?.members
          ? { ...c, members: c.members.map((userId) => ({ userId })) }
          : { id: c.id, type: c.type, allowedRoles: c.allowedRoles, members: c.members.map((userId) => ({ userId })) }
      }),
    },
    channelMember: {
      findUnique: vi.fn(async ({ where }: { where: { channelId_userId: { channelId: string; userId: string } } }) => {
        const c = state.channels.find((ch) => ch.id === where.channelId_userId.channelId)
        return c?.members.includes(where.channelId_userId.userId) ? { id: 'm' } : null
      }),
    },
    channelPost: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.posts.find((p) => p.id === where.id) ?? null),
    },
    channelPostReply: { findUnique: vi.fn(async () => null) },
    postReaction: {
      create: vi.fn(async ({ data }: { data: unknown }) => ({ id: 'r1', ...(data as object) })),
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => ({ id: 'r1', postId: 'p-plan', replyId: null, userId: 'mia' })),
      delete: vi.fn(async () => ({})),
    },
    meetingLink: {
      create: vi.fn(async ({ data }: { data: object }) => ({ id: 'l1', ...data, createdAt: new Date(), scheduledAt: null })),
      findMany: vi.fn(async () => [{ id: 'l0', url: 'https://zoom.us/j/1', createdAt: new Date(), scheduledAt: null }]),
      findUnique: vi.fn(async () => ({ id: 'l0', channelId: 'plan', postId: null, createdById: 'mia' })),
      delete: vi.fn(async () => ({})),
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

import {
  addMeetingLink, addReaction, getChannelMeetingLinks, getMentionableUsers, getPostReactions, removeMeetingLink, removeReaction,
} from './collaboration'

const as = (id: string, role: string) => (state.session = { user: { id, role } })

beforeEach(() => {
  vi.clearAllMocks()
  state.channels = [
    { id: 'plan', type: 'CHANNEL', allowedRoles: [], members: ['avery', 'casey'] },
    { id: 'team', type: 'CHANNEL', allowedRoles: [], members: ['mia', 'avery', 'casey'] },
    { id: 'group', type: 'CHANNEL', allowedRoles: [], members: ['casey', 'sam', 'mia', 'pat', 'avery'] },
  ]
  state.posts = [
    { id: 'p-plan', channelId: 'plan', authorId: 'avery' },
    { id: 'p-team', channelId: 'team', authorId: 'avery' },
  ]
})

describe('meeting links need channel access', () => {
  it('an under-18 cannot add a link to the adults-only plan channel, or read its links', async () => {
    as('mia', 'AMBASSADOR')
    expect(await addMeetingLink('plan', null, 'ZOOM', 'https://zoom.us/j/2')).toEqual({ error: 'Access denied' })
    expect(await getChannelMeetingLinks('plan')).toEqual({ error: 'Channel not found' })
    expect(db.meetingLink.create).not.toHaveBeenCalled()
    expect(db.meetingLink.findMany).not.toHaveBeenCalled()
  })

  it('cannot remove a link in a channel she can no longer use, even her own', async () => {
    as('mia', 'AMBASSADOR')
    expect(await removeMeetingLink('l0')).toEqual({ error: 'Access denied' })
    expect(db.meetingLink.delete).not.toHaveBeenCalled()
  })

  it('a member of the team channel can add and read links there', async () => {
    as('mia', 'AMBASSADOR')
    expect(await addMeetingLink('team', null, 'ZOOM', 'https://zoom.us/j/3')).toMatchObject({ success: true })
    expect(await getChannelMeetingLinks('team')).toMatchObject({ meetingLinks: [expect.objectContaining({ id: 'l0' })] })
  })

  it('a link on a post is checked against that post\'s channel', async () => {
    as('mia', 'AMBASSADOR')
    expect(await addMeetingLink(null, 'p-plan', 'ZOOM', 'https://zoom.us/j/4')).toEqual({ error: 'Access denied' })
    expect(await addMeetingLink('team', 'p-plan', 'ZOOM', 'https://zoom.us/j/4')).toEqual({ error: 'Post not found' })
  })
})

describe('reactions need channel access', () => {
  it('an under-18 cannot react to, or read reactions on, a post in the plan channel', async () => {
    as('mia', 'AMBASSADOR')
    expect(await addReaction('p-plan', null, 'heart')).toEqual({ error: 'Access denied' })
    expect(await getPostReactions('p-plan')).toEqual({ error: 'Post not found' })
    expect(await removeReaction('r1')).toEqual({ error: 'Access denied' })
    expect(db.postReaction.create).not.toHaveBeenCalled()
    expect(db.postReaction.delete).not.toHaveBeenCalled()
  })

  it('a member reacts in her own team channel', async () => {
    as('mia', 'AMBASSADOR')
    expect(await addReaction('p-team', null, 'heart')).toMatchObject({ success: true })
  })
})

describe("an under-18's email in the @mention list", () => {
  const emailOf = (r: unknown, id: string) => (r as { users: { id: string; email: string }[] }).users.find((u) => u.id === id)?.email

  it('another adult on the team channel does not get it, nor any other adult’s email (QA 2026-12-27)', async () => {
    as('avery', 'AMBASSADOR')
    const r = await getMentionableUsers('team')
    expect(emailOf(r, 'mia')).toBe('')
    expect(emailOf(r, 'casey')).toBe('')
    expect(emailOf(r, 'avery')).toBe('avery@example.com')
  })

  it('her own coach and an admin do', async () => {
    as('casey', 'COACH')
    expect(emailOf(await getMentionableUsers('team'), 'mia')).toBe('mia@example.com')
    as('jane', 'ADMIN')
    expect(emailOf(await getMentionableUsers('team'), 'mia')).toBe('mia@example.com')
  })

  it('she herself gets no adult email', async () => {
    as('mia', 'AMBASSADOR')
    const r = await getMentionableUsers('team')
    expect(emailOf(r, 'mia')).toBe('mia@example.com')
    expect(emailOf(r, 'avery')).toBe('')
    expect(emailOf(r, 'casey')).toBe('')
  })
})

describe('a weekly group chat @mention list (second adult, QA 2026-12-27)', () => {
  const list = (r: unknown) => (r as { users: { id: string; email: string; name: string }[] }).users
  const emailOf = (r: unknown, id: string) => list(r).find((u) => u.id === id)?.email
  const nameOf = (r: unknown, id: string) => list(r).find((u) => u.id === id)?.name

  it('the second adult gets no one’s email but their own', async () => {
    as('sam', 'COACH')
    const r = await getMentionableUsers('group')
    expect(list(r).filter((u) => u.email && u.id !== 'sam')).toEqual([])
    expect(emailOf(r, 'sam')).toBe('sam@example.com')
  })
  it('a parent with no name shows as "<child>\'s parent", never an email', async () => {
    as('sam', 'COACH')
    expect(nameOf(await getMentionableUsers('group'), 'pat')).toBe("Mia's parent")
    as('avery', 'AMBASSADOR')
    expect(nameOf(await getMentionableUsers('group'), 'pat')).toBe("Mia's parent")
  })
  it("the group's own coach and admins still get the emails", async () => {
    as('casey', 'COACH')
    const r = await getMentionableUsers('group')
    expect(emailOf(r, 'pat')).toBe('pat@example.com')
    expect(emailOf(r, 'mia')).toBe('mia@example.com')
    as('jane', 'ADMIN')
    expect(emailOf(await getMentionableUsers('group'), 'pat')).toBe('pat@example.com')
  })
})
