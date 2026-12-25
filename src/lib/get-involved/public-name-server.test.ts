import { beforeEach, describe, expect, it, vi } from 'vitest'

// userDisplayName gives the public name; ensureInviteSlug leaves an under-18's surname out of NEW links;
// removeProspectNotices deletes the notices about deleted prospects.
const { db, user } = vi.hoisted(() => {
  const user = { value: null as unknown }
  const db: Record<string, unknown> = {
    user: { findUnique: vi.fn(async () => user.value), update: vi.fn(async (a?: { data?: { inviteSlug?: string } }) => ({ inviteSlug: a?.data?.inviteSlug })) },
    adminNotification: { deleteMany: vi.fn(async () => ({ count: 2 })) },
  }
  return { db, user }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/push', () => ({ sendPushToUser: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Map()) }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn() }))

import { ensureInviteSlug, removeProspectNotices, userDisplayName } from './server'

const teen = {
  email: 'robin@example.com', role: 'AMBASSADOR', extraRoles: [], inviteSlug: null,
  coachProfile: null, associateProfile: null, discoveryHost: null,
  ambassadorProfile: { firstName: 'Robin', lastName: 'Consent', dateOfBirth: null, parentUserId: 'p1', parentFirstName: 'Pat', parentLastName: 'Consent', parentEmail: 'pat@example.com', parentPhone: null },
}
const adult = { ...teen, email: 'sam@example.com', ambassadorProfile: { ...teen.ambassadorProfile, firstName: 'Sam', lastName: 'Smith', dateOfBirth: new Date('1995-01-01'), parentUserId: null, parentEmail: null, parentFirstName: null, parentLastName: null } }
const update = (db.user as { update: ReturnType<typeof vi.fn> }).update
beforeEach(() => update.mockClear())

describe('public names', () => {
  it('an under-18 is "Robin C." in public; the team still gets the full name', async () => {
    user.value = teen
    const n = await userDisplayName('u1')
    expect(n).toMatchObject({ public: 'Robin C.', full: 'Robin Consent', minor: true })
  })
  it('an adult is the same in public and to the team', async () => {
    user.value = adult
    expect(await userDisplayName('u2')).toMatchObject({ public: 'Sam Smith', full: 'Sam Smith', minor: false })
  })
  it("a new link for an under-18 leaves the surname out", async () => {
    user.value = teen
    expect(await ensureInviteSlug('u1')).not.toMatch(/consent/i)
  })
  it('an existing link is kept as it is', async () => {
    user.value = { ...teen, inviteSlug: 'robin-consent' }
    expect(await ensureInviteSlug('u1')).toBe('robin-consent')
    expect(update).not.toHaveBeenCalled()
  })
})

describe('removeProspectNotices', () => {
  it("deletes only the notices about those prospects", async () => {
    expect(await removeProspectNotices(['pr1'])).toBe(2)
    expect((db.adminNotification as { deleteMany: ReturnType<typeof vi.fn> }).deleteMany).toHaveBeenCalledWith({ where: { entityType: 'Prospect', entityId: { in: ['pr1'] } } })
  })
  it('does nothing for an empty list', async () => expect(await removeProspectNotices([])).toBe(0))
})
