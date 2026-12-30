import { beforeEach, describe, expect, it, vi } from 'vitest'

// QA 2026-12-27: Roles made an APPROVED ambassador with no date of birth and no parent, so a 16-year-old was treated
// as an adult. Now an ambassador profile made here needs a date of birth, and only for 18 or over.
const db = vi.hoisted(() => {
  const tx = {
    coachProfile: { create: vi.fn() },
    businessExcellenceCRM: { create: vi.fn() },
    websiteContentStatus: { create: vi.fn() },
    ambassador: { create: vi.fn() },
    user: { update: vi.fn() },
    auditLog: { create: vi.fn() },
  }
  return {
    tx,
    user: { findUnique: vi.fn() },
    coachProfile: { findUnique: vi.fn(async () => ({ id: 'cp-ready' })) },
    discoveryCall: { count: vi.fn(async () => 0) },
    ambassador: { findUnique: vi.fn(async () => ({ id: 'a-new' })) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  }
})
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'admin', role: 'ADMIN' } })) }))
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
// Release C: telling the coach is tested in src/lib/ambassador-checklist.
vi.mock('@/lib/ambassador-checklist/server', () => ({ coachAssigned: vi.fn() }))
vi.mock('@/lib/coach-path/server', () => ({ newAmbassadorRefusal: vi.fn(async () => null), coachMayTakeYoungPeople: vi.fn(async () => true) }))

import { setUserRoles } from './users'

const yearsAgo = (n: number, days = 0) => {
  const d = new Date()
  d.setUTCFullYear(d.getUTCFullYear() - n)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const input = (dateOfBirth?: string) => ({ userId: 'u1', roles: ['AMBASSADOR' as const], firstName: 'Kai', lastName: 'Test', ambassadorCoachId: 'cp-ready', dateOfBirth })

beforeEach(() => {
  vi.clearAllMocks()
  db.user.findUnique.mockResolvedValue({ id: 'u1', email: 'kai@example.com', role: 'AMBASSADOR', extraRoles: [], coachProfile: null, ambassadorProfile: null, associateProfile: null })
})

describe('setUserRoles: an ambassador profile needs an adult date of birth', () => {
  it('no date of birth: refused, nothing made', async () => {
    expect(await setUserRoles(input())).toEqual({ error: 'Add their date of birth first' })
    expect(db.tx.ambassador.create).not.toHaveBeenCalled()
  })
  it('a day that does not exist is refused, not rolled over (QA)', async () => {
    expect(await setUserRoles(input('2001-02-31'))).toEqual({ error: 'Add their date of birth first' })
    expect(db.tx.ambassador.create).not.toHaveBeenCalled()
  })
  it('a future date is refused', async () => {
    expect(await setUserRoles(input(yearsAgo(-1)))).toEqual({ error: 'Add their date of birth first' })
  })
  it('under 18 (one day short): refused and pointed to Create Ambassador', async () => {
    const r = await setUserRoles(input(yearsAgo(18, 1)))
    expect(r).toMatchObject({ error: expect.stringContaining("They're under 18, so a parent needs to agree first.") })
    expect((r as { error: string }).error).toContain('Admin > Ambassadors with Create Ambassador')
    expect(db.tx.ambassador.create).not.toHaveBeenCalled()
  })
  it('16: refused', async () => {
    expect(await setUserRoles(input(yearsAgo(16)))).toMatchObject({ error: expect.stringContaining('under 18') })
  })
  it('just 18: made, with the date of birth stored', async () => {
    expect(await setUserRoles(input(yearsAgo(18, -1)))).toMatchObject({ success: true })
    expect(db.tx.ambassador.create).toHaveBeenCalledWith({ data: expect.objectContaining({ dateOfBirth: expect.any(Date), status: 'APPROVED' }) })
  })
  it('a login that already has its ambassador profile needs no date of birth to change roles', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u1', email: 'kai@example.com', role: 'AMBASSADOR', extraRoles: [], coachProfile: null, ambassadorProfile: { id: 'a1', firstName: 'Kai', lastName: 'Test' }, associateProfile: null })
    expect(await setUserRoles({ userId: 'u1', roles: ['AMBASSADOR'] })).toMatchObject({ success: true })
  })
})
