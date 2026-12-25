import { beforeEach, describe, expect, it, vi } from 'vitest'

// Release B: createJourneyLogin (used by Join, "create my login", payments and the admin's
// "place with this coach") makes no login for a 17-and-under until the parent has approved.
const { db, gate, created } = vi.hoisted(() => {
  const created: Record<string, unknown>[] = []
  const gate = { value: { needed: false } as Record<string, unknown> }
  const db: Record<string, unknown> = {
    prospect: {
      findUnique: vi.fn(async () => ({
        id: 'p1', firstName: 'Robin', lastName: 'Consent', email: 'robin@example.com', phone: null, city: null, ageRange: 'UNDER_18', status: 'ORIENTATION_COMPLETED',
        userId: null, journeyRole: 'YOUTH_AMBASSADOR', roleConfigSnapshot: null, roleTermsAcceptedAt: new Date(), pendingPasswordHash: 'hash', coachProfileId: null,
        parentName: 'Pat Parent', parentEmail: 'pat@example.com', parentPhone: null, parentRelationship: 'Parent', parentConsentAt: new Date(), payment: null,
        invitedBy: { id: 'u-coach', coachProfile: { id: 'c1' }, ambassadorProfile: null, associateProfile: null },
      })),
      update: vi.fn(async () => ({})),
    },
    user: { findFirst: vi.fn(async () => null), create: vi.fn(async (a: { data: Record<string, unknown> }) => { created.push(a.data); return { id: 'u-new' } }) },
    ambassador: { create: vi.fn(async () => ({})) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  }
  return { db, gate, created }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn() }))
vi.mock('@/lib/welcome-invite', () => ({ sendWelcomeInvite: vi.fn() }))
vi.mock('./emails/team', () => ({ sendInviterJoined: vi.fn() }))
vi.mock('./server', () => ({ emailEquals: (e: string) => e, notifyAdmins: vi.fn(), transitionStatus: vi.fn(async () => true) }))
vi.mock('./roles', () => ({ prospectRoleConfig: async () => ({ role: 'YOUTH_AMBASSADOR', label: 'Youth ambassador', billing: 'FREE', priceCents: 0 }) }))
vi.mock('./role-approval', () => ({ NEEDS_PARENT_ERROR: 'waiting for parent', roleApprovalGate: vi.fn(async () => gate.value) }))

import { createJourneyLogin } from './login'

beforeEach(() => { created.length = 0 })

describe('no login before the parent approves', () => {
  it('refused while waiting, checked on the server', async () => {
    gate.value = { needed: true, allowed: false, publicInvitePage: false }
    expect(await createJourneyLogin('p1')).toEqual({ ok: false, error: 'waiting for parent', code: 'NEEDS_PARENT' })
    expect(created).toHaveLength(0)
  })
  it('after approval: login made, invite page off without the tick', async () => {
    gate.value = { needed: true, allowed: true, publicInvitePage: false }
    expect(await createJourneyLogin('p1')).toMatchObject({ ok: true })
    expect(created[0].invitePageOffAt).toBeInstanceOf(Date)
  })
  it('after approval with the tick: invite page on', async () => {
    gate.value = { needed: true, allowed: true, publicInvitePage: true }
    await createJourneyLogin('p1')
    expect(created[0].invitePageOffAt).toBeNull()
  })
  it('not needed (18 and over): unchanged, page on', async () => {
    gate.value = { needed: false }
    await createJourneyLogin('p1')
    expect(created[0].invitePageOffAt).toBeNull()
  })
})
