import { beforeEach, describe, expect, it, vi } from 'vitest'

// Approving an ambassador whose parent hasn't said yes is refused; everyone else is unchanged.

const { db, amb } = vi.hoisted(() => {
  const amb = { value: null as null | { firstName: string; dateOfBirth?: Date | null; parentalConsentGiven?: boolean; user?: { journeyProspect: { ageRange: string } | null } | null; parentConsent: { givenAt: Date | null; declinedAt: Date | null } | null } }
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

const KID = new Date('2011-06-01T12:00:00Z')
const ADULT = new Date('1999-06-01T12:00:00Z')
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
    amb.value = { firstName: 'Robin', dateOfBirth: KID, parentConsent: { givenAt: new Date(), declinedAt: null } }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ success: true })
  })
  it('no consent request (older accounts, 18+): approved as before', async () => {
    amb.value = { firstName: 'Sam', dateOfBirth: ADULT, parentConsent: null }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ success: true })
  })
  it('other statuses are never blocked', async () => {
    amb.value = { firstName: 'Robin', parentConsent: { givenAt: null, declinedAt: null } }
    expect(await updateAmbassadorStatus('a1', 'ON_HOLD')).toEqual({ success: true })
  })
})

describe('approving needs a known age (QA 2026-12-27)', () => {
  it('no date of birth and no Get Involved band: refused', async () => {
    amb.value = { firstName: 'Dee', dateOfBirth: null, parentConsent: null, user: null }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ error: expect.stringContaining("Add Dee's date of birth first") })
    expect(update).not.toHaveBeenCalled()
  })
  it('under 18 by date of birth with no parent consent on file: refused', async () => {
    amb.value = { firstName: 'Kai', dateOfBirth: KID, parentalConsentGiven: false, parentConsent: null }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ error: expect.stringContaining('under 18, and no parent has agreed yet') })
  })
  it('Get Involved under-18 with consent given (no date of birth): approved', async () => {
    amb.value = { firstName: 'Gia', dateOfBirth: null, parentalConsentGiven: true, parentConsent: null, user: { journeyProspect: { ageRange: 'UNDER_18' } } }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ success: true })
  })
  it('Get Involved adult band (no date of birth): approved', async () => {
    amb.value = { firstName: 'Ari', dateOfBirth: null, parentConsent: null, user: { journeyProspect: { ageRange: 'AGE_18_24' } } }
    expect(await updateAmbassadorStatus('a1', 'APPROVED')).toEqual({ success: true })
  })
})

