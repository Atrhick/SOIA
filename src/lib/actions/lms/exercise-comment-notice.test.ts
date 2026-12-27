import { beforeEach, describe, expect, it, vi } from 'vitest'
// Pause (Release 3) is tested in pause-policy.test.ts and collaboration-minor.test.ts; nobody here is paused.
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => null, pausedRefusalFor: async () => null }))

// addExerciseComment tells the learner (bell notice) and nobody else; never while viewing as someone.

const { session, db } = vi.hoisted(() => ({
  session: { user: {} as Record<string, unknown> },
  db: {
    lMSExerciseAnswer: { findUnique: vi.fn() },
    ambassador: { findUnique: vi.fn() },
    lMSExerciseComment: { create: vi.fn() },
    user: { findUnique: vi.fn() },
    adminNotification: { findFirst: vi.fn(), create: vi.fn() },
  } as Record<string, Record<string, ReturnType<typeof vi.fn>>>,
}))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => session) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db, withPushTag: (_t: string, fn: () => Promise<unknown>) => fn() }))
vi.mock('@/lib/tasks/server', () => ({
  loadPeople: async (ids: string[]) => new Map(ids.map((id) => [id, { name: id === 'ccoach0000000000000000001' ? 'Casey Coach' : '', role: id.startsWith('cadmin') ? 'ADMIN' : 'COACH', extraRoles: [] }])),
  displayName: (p: { name: string; role: string } | undefined) => (p?.name ? p.name : p?.role === 'ADMIN' ? 'Admin team' : 'Team member'),
}))

import { addExerciseComment } from './exercises'

const ID = { coach: 'ccoach0000000000000000001', otherCoach: 'ccoach0000000000000000002', admin: 'cadmin0000000000000000001', amb: 'cambas0000000000000000001', answer: 'canswr0000000000000000001' }

beforeEach(() => {
  vi.clearAllMocks()
  db.lMSExerciseAnswer.findUnique.mockResolvedValue({ id: ID.answer, userId: ID.amb, contentBlock: { title: 'Proof I’m becoming: week 2', lessonId: 'l1', lesson: { module: { courseId: 'c1' } } } })
  db.ambassador.findUnique.mockResolvedValue({ coach: { userId: ID.coach } })
  db.lMSExerciseComment.create.mockResolvedValue({ id: 'cm1', createdAt: new Date() })
  db.user.findUnique.mockResolvedValue({ role: 'AMBASSADOR', extraRoles: [] })
  db.adminNotification.findFirst.mockResolvedValue(null)
  db.adminNotification.create.mockResolvedValue({})
})
const as = (id: string, role: string, isImpersonating = false) => (session.user = { id, role, isImpersonating })

describe('who is told about a comment on an answer', () => {
  it("the ambassador's coach comments: the ambassador gets one LEARNING notice, with no comment text", async () => {
    as(ID.coach, 'COACH')
    expect(await addExerciseComment(ID.answer, 'What made this one easier?')).toMatchObject({ success: true })
    expect(db.adminNotification.create).toHaveBeenCalledTimes(1)
    const data = db.adminNotification.create.mock.calls[0][0].data
    expect(data).toMatchObject({ userId: ID.amb, type: 'LEARNING', title: 'Casey Coach commented on your answer: Proof I’m becoming: week 2' })
    expect(JSON.stringify(data)).not.toContain('easier')
    expect(data.actionUrl).toMatch(/^\/ambassador\/learning\/c1\/l1#/)
  })
  it('an admin without a profile name is "Admin team", never an email', async () => {
    as(ID.admin, 'ADMIN')
    await addExerciseComment(ID.answer, 'Nice')
    expect(db.adminNotification.create.mock.calls[0][0].data.title.startsWith('Admin team commented')).toBe(true)
  })
  it('an admin viewing as someone can not comment, and nobody is told', async () => {
    as(ID.admin, 'COACH', true)
    const r = await addExerciseComment(ID.answer, 'Nice')
    expect(r).toHaveProperty('error')
    expect(db.adminNotification.create).not.toHaveBeenCalled()
  })
  it('another coach can not comment, and nobody is told', async () => {
    as(ID.otherCoach, 'COACH')
    expect(await addExerciseComment(ID.answer, 'Nice')).toHaveProperty('error')
    expect(db.adminNotification.create).not.toHaveBeenCalled()
  })
  it('a second comment within a few minutes adds no second notice', async () => {
    as(ID.coach, 'COACH')
    db.adminNotification.findFirst.mockResolvedValue({ isRead: false, createdAt: new Date(Date.now() - 2 * 60_000) })
    expect(await addExerciseComment(ID.answer, 'One more thing')).toMatchObject({ success: true })
    expect(db.adminNotification.create).not.toHaveBeenCalled()
  })
  it('a failed notice never fails the comment', async () => {
    as(ID.coach, 'COACH')
    db.adminNotification.create.mockRejectedValue(new Error('down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await addExerciseComment(ID.answer, 'Still saved')).toMatchObject({ success: true })
  })
})
