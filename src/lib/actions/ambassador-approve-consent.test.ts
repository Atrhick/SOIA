import { beforeEach, describe, expect, it, vi } from 'vitest'

// Approving an ambassador whose parent hasn't said yes is refused; everyone else is unchanged.

const { db, amb } = vi.hoisted(() => {
  const amb = { value: null as null | { firstName: string; parentConsent: { givenAt: Date | null; declinedAt: Date | null } | null } }
  const db: Record<string, unknown> = {
    ambassador: { findUnique: vi.fn(async () => amb.value), update: vi.fn(async () => ({})) },
    auditLog: { create: vi.fn(async () => ({})) },
  }
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db)
  return { db, amb }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'admin1', role: 'ADMIN' } })) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { updateAmbassadorStatus } from './ambassadors'

const update = (db.ambassador as { update: ReturnType<typeof vi.fn> }).update
beforeEach(() => update.mockClear())

describe('approving an ambassador with a parent consent request', () => {
  it('parent has not answered: refused, with the reason', async () => {
    amb.value = { firstName: 'Robin', parentConsent: { givenAt: null, declinedAt: null } }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ error: expect.stringMatching(/Robin's parent hasn't confirmed/) })
    expect(update).not.toHaveBeenCalled()
  })
  it('parent said no: refused, with the reason', async () => {
    amb.value = { firstName: 'Robin', parentConsent: { givenAt: null, declinedAt: new Date() } }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ error: expect.stringMatching(/Robin's parent said no/) })
    expect(update).not.toHaveBeenCalled()
  })
  it('parent said yes: approved', async () => {
    amb.value = { firstName: 'Robin', parentConsent: { givenAt: new Date(), declinedAt: null } }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ success: true })
  })
  it('no consent request (older accounts, 18+): approved as before', async () => {
    amb.value = { firstName: 'Sam', parentConsent: null }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ success: true })
  })
  it('other statuses are never blocked', async () => {
    amb.value = { firstName: 'Robin', parentConsent: { givenAt: null, declinedAt: null } }
    expect(await updateAmbassadorStatus('a1', 'ON_HOLD')).toEqual({ success: true })
  })
})
