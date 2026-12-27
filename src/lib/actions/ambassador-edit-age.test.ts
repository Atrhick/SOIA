import { beforeEach, describe, expect, it, vi } from 'vitest'

// Admin Edit (QA 2026-12-27): an empty field never clears a stored date of birth; a change across 18 needs the
// admin to confirm and is audited with both dates; moving to under 18 needs a parent and starts the consent.
const st = vi.hoisted(() => ({ amb: null as Record<string, unknown> | null, lastAudit: null as null | { details: string } }))
const db = vi.hoisted(() => {
  const db: Record<string, unknown> = {
    ambassador: { findUnique: vi.fn(async () => st.amb), update: vi.fn(async () => ({})) },
    coachProfile: { findUnique: vi.fn(async () => ({ id: 'c1' })) },
    user: { findFirst: vi.fn(async () => null), update: vi.fn() },
    auditLog: { create: vi.fn(async () => ({})), findFirst: vi.fn(async () => st.lastAudit) },
    ambassadorParentConsent: { updateMany: vi.fn(async () => ({ count: 1 })) },
  }
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db)
  return db
})
const consent = vi.hoisted(() => ({ openConsentRequest: vi.fn(async () => 'tok'), emailParentLink: vi.fn(async () => ({ sent: true, to: 'mum@example.com' })) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'admin1', role: 'ADMIN' } })) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ambassador-consent/server', () => consent)
vi.mock('@/lib/coach-path/server', () => ({ newAmbassadorRefusal: vi.fn(async () => null) }))
vi.mock('@/lib/login-status', () => ({ forgetLogin: vi.fn() }))
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => null, pausedRefusalFor: async () => null }))

import { adminUpdateAmbassador } from './ambassadors'

const update = (db.ambassador as { update: ReturnType<typeof vi.fn> }).update
const audit = (db.auditLog as { create: ReturnType<typeof vi.fn> }).create
const base = {
  id: 'a1', userId: 'u1', firstName: 'Kai', lastName: 'Test', email: 'kai@example.com', phone: null, phoneCountryCode: null, region: null,
  address1: null, address2: null, city: null, state: null, postalCode: null, country: null, notes: null, coachId: 'c1',
  parentUserId: null, parentFirstName: null, parentLastName: null, parentEmail: null, parentPhone: null, parentRelationship: null,
  user: { id: 'u1', email: 'kai@example.com' }, parentConsent: null,
}
const form = (f: Record<string, string>) => {
  const d = new FormData()
  for (const [k, v] of Object.entries({ firstName: 'Kai', lastName: 'Test', email: 'kai@example.com', coachId: 'c1', ...f })) d.set(k, v)
  return d
}
const yearsAgo = (n: number) => `${new Date().getUTCFullYear() - n}-03-15`

beforeEach(() => { vi.clearAllMocks(); st.lastAudit = null })

describe('admin Edit and the date of birth', () => {
  it('an empty field keeps the stored date', async () => {
    st.amb = { ...base, dateOfBirth: new Date('2010-03-15T12:00:00Z') }
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: '', notes: 'hi' }))).toEqual({ success: true })
    expect(update.mock.calls[0][0].data.dateOfBirth).toEqual(new Date('2010-03-15T12:00:00Z'))
  })
  it('a day that does not exist is refused', async () => {
    st.amb = { ...base, dateOfBirth: null }
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: '2001-02-31' }))).toEqual({ error: 'Enter a valid date of birth' })
  })
  it('under 18 -> adult: asks to confirm, then saves and audits both dates', async () => {
    st.amb = { ...base, dateOfBirth: new Date(`${yearsAgo(15)}T12:00:00Z`) }
    const ask = await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(30) }))
    expect(ask).toMatchObject({ confirmAge: 'TO_ADULT', error: expect.stringContaining('This makes Kai 18 or over') })
    expect(update).not.toHaveBeenCalled()
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(30), confirmAgeChange: '1' }))).toEqual({ success: true })
    expect(audit).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'AMBASSADOR_AGE_CHANGED', details: expect.stringContaining(`"from":"${yearsAgo(15)}","to":"${yearsAgo(30)}"`) }) })
    expect(consent.openConsentRequest).not.toHaveBeenCalled()
  })
  it('adult (no date, no parent) -> under 18: needs the parent first, then confirm, then starts consent', async () => {
    st.amb = { ...base, dateOfBirth: null }
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(15), confirmAgeChange: '1' }))).toMatchObject({ needParent: true })
    const parent = { parentFirstName: 'Mia', parentEmail: 'mum@example.com', parentRelationship: 'Mother' }
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(15), ...parent }))).toMatchObject({ confirmAge: 'TO_MINOR' })
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(15), ...parent, parentEmail: 'KAI@example.com', confirmAgeChange: '1' }))).toMatchObject({ needParent: true })
    const r = await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(15), ...parent, confirmAgeChange: '1' }))
    expect(r).toMatchObject({ success: true, message: expect.stringContaining('We emailed mum@example.com') })
    expect(update.mock.calls[0][0].data).toMatchObject({ parentFirstName: 'Mia', parentEmail: 'mum@example.com', parentRelationship: 'Mother', parentalConsentGiven: false })
    expect(consent.openConsentRequest).toHaveBeenCalledWith(expect.anything(), 'a1')
    expect(consent.emailParentLink).toHaveBeenCalledWith('a1', 'tok')
  })
  it('moving to under 18 when the parent already agreed before: no new request', async () => {
    st.amb = { ...base, dateOfBirth: new Date(`${yearsAgo(30)}T12:00:00Z`), parentEmail: 'mum@example.com', parentFirstName: 'Mia', parentConsent: { givenAt: new Date() } }
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(15), confirmAgeChange: '1' }))).toEqual({ success: true })
    expect(consent.openConsentRequest).not.toHaveBeenCalled()
  })
  it('a change that stays on the same side of 18 needs no confirm', async () => {
    st.amb = { ...base, dateOfBirth: new Date(`${yearsAgo(30)}T12:00:00Z`) }
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(31) }))).toEqual({ success: true })
    expect(audit.mock.calls.some((c) => c[0].data.action === 'AMBASSADOR_AGE_CHANGED')).toBe(false)
  })
})

describe('a corrected mistake (QA fix 1)', () => {
  const closeCall = () => (db.ambassadorParentConsent as { updateMany: ReturnType<typeof vi.fn> }).updateMany
  it('moving back to 18+ closes the unanswered request, audits it, and takes off the parent this mistake added', async () => {
    // Step 1: 20 -> 16 adds a parent; capture the audit details it writes.
    st.amb = { ...base, dateOfBirth: new Date(`${yearsAgo(20)}T12:00:00Z`) }
    const parent = { parentFirstName: 'Mia', parentEmail: 'Mum@example.com', parentRelationship: 'Mother' }
    await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(16), ...parent, confirmAgeChange: '1' }))
    const ageRow = audit.mock.calls.map((c) => c[0].data).find((d) => d.action === 'AMBASSADOR_AGE_CHANGED')
    expect(JSON.parse(ageRow.details)).toMatchObject({ direction: 'TO_MINOR', parentAdded: true })
    expect(ageRow.details).not.toContain('example.com')
    vi.clearAllMocks()
    // Step 2: correct to 19.
    st.lastAudit = { details: ageRow.details }
    st.amb = { ...base, dateOfBirth: new Date(`${yearsAgo(16)}T12:00:00Z`), parentFirstName: 'Mia', parentEmail: 'mum@example.com', parentRelationship: 'Mother', parentalConsentGiven: false,
      parentConsent: { tokenHash: 'h', requestedAt: new Date(), givenAt: null, declinedAt: null, closedAt: null } }
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(19), confirmAgeChange: '1' }))).toEqual({ success: true })
    expect(closeCall()).toHaveBeenCalledWith({ where: { ambassadorId: 'a1', givenAt: null, closedAt: null }, data: { closedAt: expect.any(Date) } })
    expect(audit.mock.calls.map((c) => c[0].data.action)).toContain('PARENT_CONSENT_CLOSED')
    expect(update.mock.calls[0][0].data).toMatchObject({ parentFirstName: null, parentEmail: null, parentRelationship: null })
  })
  it('a parent that was already there (or changed since) stays; a no is closed too, so it stops blocking', async () => {
    st.lastAudit = null
    st.amb = { ...base, dateOfBirth: new Date(`${yearsAgo(16)}T12:00:00Z`), parentFirstName: 'Mia', parentEmail: 'mum@example.com',
      parentConsent: { tokenHash: 'h', requestedAt: new Date(), givenAt: null, declinedAt: new Date(), closedAt: null } }
    expect(await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(19), confirmAgeChange: '1' }))).toEqual({ success: true })
    expect(closeCall()).toHaveBeenCalled()
    expect(update.mock.calls[0][0].data.parentEmail).toBeUndefined()
  })
  it('a yes is never closed', async () => {
    st.amb = { ...base, dateOfBirth: new Date(`${yearsAgo(16)}T12:00:00Z`), parentEmail: 'mum@example.com', parentFirstName: 'Mia',
      parentConsent: { tokenHash: 'h', requestedAt: new Date(), givenAt: new Date(), declinedAt: null, closedAt: null } }
    await adminUpdateAmbassador('a1', form({ dateOfBirth: yearsAgo(19), confirmAgeChange: '1' }))
    expect(closeCall()).not.toHaveBeenCalled()
  })
})

describe('already under 18 with no parent (QA fix 2)', () => {
  it('the parent fields on save start the request; blank parent fields save the rest without asking', async () => {
    st.amb = { ...base, dateOfBirth: new Date(`${yearsAgo(16)}T12:00:00Z`), parentalConsentGiven: false }
    expect(await adminUpdateAmbassador('a1', form({ notes: 'x', sendParentRequest: '1' }))).toEqual({ success: true })
    expect(consent.openConsentRequest).not.toHaveBeenCalled()
    expect(await adminUpdateAmbassador('a1', form({ sendParentRequest: '1', parentFirstName: 'Mia' }))).toMatchObject({ needParent: true })
    const r = await adminUpdateAmbassador('a1', form({ sendParentRequest: '1', parentFirstName: 'Mia', parentEmail: 'mum@example.com', parentRelationship: 'Mother' }))
    expect(r).toMatchObject({ success: true, message: expect.stringContaining('We emailed') })
    expect(consent.openConsentRequest).toHaveBeenCalledWith(expect.anything(), 'a1')
    expect(audit.mock.calls.map((c) => c[0].data.action)).toContain('PARENT_CONSENT_REQUESTED')
  })
  it('not offered when a request is already waiting', async () => {
    st.amb = { ...base, dateOfBirth: new Date(`${yearsAgo(16)}T12:00:00Z`), parentEmail: 'mum@example.com', parentFirstName: 'Mia',
      parentConsent: { tokenHash: 'h', requestedAt: new Date(), givenAt: null, declinedAt: null, closedAt: null } }
    await adminUpdateAmbassador('a1', form({ sendParentRequest: '1', parentFirstName: 'Mia', parentEmail: 'mum@example.com', parentRelationship: 'Mother', notes: 'y' }))
    expect(consent.openConsentRequest).not.toHaveBeenCalled()
  })
})

