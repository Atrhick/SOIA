import { beforeEach, describe, expect, it, vi } from 'vitest'

// Interview notes go to the admin-only field; the open "change any ambassador" actions are gone.
const { db } = vi.hoisted(() => {
  const db: Record<string, unknown> = {
    ambassadorOnboardingTask: { findFirst: vi.fn(async () => ({ id: 't-int' })) },
    ambassadorOnboardingProgress: { upsert: vi.fn(async () => ({ id: 'p1' })) },
    auditLog: { create: vi.fn(async () => ({})) },
  }
  return { db }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'admin1', role: 'ADMIN' } })) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import * as onboarding from './ambassador-onboarding'
const upsert = (db.ambassadorOnboardingProgress as { upsert: ReturnType<typeof vi.fn> }).upsert
beforeEach(() => upsert.mockClear())

describe('interview notes', () => {
  it('are saved in adminNotes, never in notes', async () => {
    expect(await onboarding.approveInterview('a1', 'Private thought')).toEqual({ success: true })
    const arg = upsert.mock.calls[0][0] as { update: Record<string, unknown>; create: Record<string, unknown> }
    expect(arg.update.adminNotes).toBe('Private thought')
    expect(arg.update.notes).toBeNull()
    expect(arg.create.adminNotes).toBe('Private thought')
    expect(arg.create.notes).toBeUndefined()
  })
})

describe('removed actions', () => {
  it('no longer exist, so nobody can call them', () => {
    expect('updateAmbassadorOnboardingProgress' in onboarding).toBe(false)
    expect('getAmbassadorOnboardingProgress' in onboarding).toBe(false)
    expect('getAmbassadorOnboardingTasks' in onboarding).toBe(false)
  })
  it('getAmbassadorProfile and resetAmbassadorPassword are gone from ambassador-auth.ts', async () => {
    const mod = await import('./ambassador-auth')
    expect('getAmbassadorProfile' in mod).toBe(false)
    expect('resetAmbassadorPassword' in mod).toBe(false)
  })
  it('updateAssessmentStatus is gone from ambassadors.ts', async () => {
    const mod = await import('./ambassadors')
    expect('updateAssessmentStatus' in mod).toBe(false)
  })
})
