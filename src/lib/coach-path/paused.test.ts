import { beforeEach, describe, expect, it, vi } from 'vitest'

const st = vi.hoisted(() => ({ paused: [] as string[], session: null as null | { user: { id: string; role: string } } }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => st.session) }))
vi.mock('@/lib/prisma', () => {
  const db = { coachPath: { count: vi.fn(async ({ where }: { where: { coach: { userId: string } } }) => (st.paused.includes(where.coach.userId) ? 1 : 0)) } }
  return { prisma: db, default: db }
})

import { pausedRefusalFor, refuseIfPaused } from './paused'

const LINE = 'Your coaching is paused for now. Please get in touch with the team.'
beforeEach(() => { st.paused = ['u1']; st.session = null })

describe('the one pause check (Release 3)', () => {
  it('a paused coach gets the neutral line; others nothing', async () => {
    expect(await pausedRefusalFor({ id: 'u1', role: 'COACH' })).toBe(LINE)
    expect(await pausedRefusalFor({ id: 'u2', role: 'COACH' })).toBeNull()
  })
  it("an admin who is also a paused coach keeps their admin work; in their coach view they're paused", async () => {
    expect(await pausedRefusalFor({ id: 'u1', role: 'ADMIN' })).toBeNull()
    expect(await pausedRefusalFor({ id: 'u1', role: 'SUB_ADMIN' })).toBeNull()
    st.session = { user: { id: 'u1', role: 'COACH' } }
    expect(await refuseIfPaused()).toBe(LINE)
  })
  it('not signed in: left to the action', async () => {
    expect(await refuseIfPaused()).toBeNull()
  })
})
