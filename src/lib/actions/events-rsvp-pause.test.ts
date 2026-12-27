import { beforeEach, describe, expect, it, vi } from 'vitest'

// Pause (Release 3): a paused coach may answer No to an event, never Yes or Maybe (young people may be there).
const st = vi.hoisted(() => ({ paused: null as string | null }))
const db = vi.hoisted(() => ({
  coachProfile: { findUnique: vi.fn(async () => ({ id: 'cp1', userId: 'coach', ambassadors: [] })) },
  event: { findFirst: vi.fn(async () => ({ id: 'e1' })) },
  eventRSVP: { upsert: vi.fn(async () => ({})) },
}))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'coach', role: 'COACH' } })) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => st.paused, pausedRefusalFor: async () => st.paused }))

import { submitRSVP } from './events'

const LINE = 'Your coaching is paused for now. Please get in touch with the team.'
beforeEach(() => { vi.clearAllMocks(); st.paused = LINE })

describe('RSVP while paused', () => {
  it('Yes and Maybe are refused, nothing saved', async () => {
    expect(await submitRSVP('e1', 'YES')).toEqual({ error: LINE })
    expect(await submitRSVP('e1', 'MAYBE')).toEqual({ error: LINE })
    expect(db.eventRSVP.upsert).not.toHaveBeenCalled()
  })
  it('No still works', async () => {
    const r = await submitRSVP('e1', 'NO')
    expect(r).not.toEqual({ error: LINE })
    expect(db.eventRSVP.upsert).toHaveBeenCalled()
  })
})
