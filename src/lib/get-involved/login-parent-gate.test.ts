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
    user: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async (a: { data: Record<string, unknown> }) => { created.push(a.data); return { id: 'u-new' } }),
      findUnique: vi.fn(async () => ({ invitePageOffAt: created[0]?.invitePageOffAt ?? null })),
    },
    ambassador: { create: vi.fn(async () => ({})), findUnique: vi.fn(async () => ({ id: 'a1', coach: { firstName: 'Casey' } })) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  }
  return { db, gate, created }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
const mails = vi.hoisted(() => [] as { to: string; html: string }[])
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async (m: { to: string; html: string }) => { mails.push(m); return { sent: true } }) }))
vi.mock('@/lib/welcome-invite', () => ({ sendWelcomeInvite: vi.fn() }))
vi.mock('./emails/team', () => ({ sendInviterJoined: vi.fn() }))
// Release C: telling the coach is tested in src/lib/ambassador-checklist. The Release B lines below are checked
// with the switch off; the Release C first step has its own test at the end.
const releaseC = vi.hoisted(() => ({ on: false }))
vi.mock('@/lib/release-c-switch', () => ({ get RELEASE_C_ON() { return releaseC.on } }))
vi.mock('@/lib/ambassador-checklist/server', () => ({ coachAssigned: vi.fn() }))
vi.mock('./server', () => ({ emailEquals: (e: string) => e, notifyAdmins: vi.fn(), transitionStatus: vi.fn(async () => true) }))
vi.mock('./roles', () => ({ prospectRoleConfig: async () => ({ role: 'YOUTH_AMBASSADOR', label: 'Youth ambassador', billing: 'FREE', priceCents: 0 }) }))
vi.mock('./role-approval', () => ({ NEEDS_PARENT_ERROR: 'waiting for parent', roleApprovalGate: vi.fn(async () => gate.value) }))
const coachReady = vi.hoisted(() => ({ value: true }))
vi.mock('@/lib/coach-path/server', () => ({ coachMayTakeNewAmbassadors: vi.fn(async (id: string | null) => !!id && coachReady.value) }))

import { completeJourney, createJourneyLogin } from './login'

beforeEach(() => { created.length = 0; mails.length = 0; coachReady.value = true })

describe('coach path: only a Ready coach takes a new ambassador', () => {
  it("the inviter's coach isn't Ready: no login, waits for a coach (NEEDS_COACH)", async () => {
    gate.value = { needed: true, allowed: true, publicInvitePage: false }
    coachReady.value = false
    expect(await createJourneyLogin('p1')).toMatchObject({ ok: false, code: 'NEEDS_COACH' })
    expect(created).toHaveLength(0)
  })
  it('an admin-chosen coach who isn\'t Ready is refused too', async () => {
    gate.value = { needed: false }
    coachReady.value = false
    expect(await createJourneyLogin('p1', { coachProfileId: 'c2' })).toMatchObject({ ok: false, code: 'NEEDS_COACH' })
  })
})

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

describe('"login ready" email: the first step matches the invite page (teen and parent copy)', () => {
  it('page off: both copies say sign in and look around, never One-A-Day', async () => {
    gate.value = { needed: true, allowed: true, publicInvitePage: false }
    expect(await completeJourney('p1')).toMatchObject({ ok: true })
    expect(mails.map((m) => m.to)).toEqual(['robin@example.com', 'pat@example.com'])
    for (const m of mails) {
      expect(m.html).toContain('sign in and have a look around')
      expect(m.html).not.toMatch(/One-A-Day|Get Involved link/)
    }
  })
  it('page on: the One-A-Day line', async () => {
    gate.value = { needed: true, allowed: true, publicInvitePage: true }
    await completeJourney('p1')
    expect(mails[0].html).toContain('One-A-Day')
  })
  it('Release C: an ambassador is told to talk to their coach (teen and parent copy)', async () => {
    releaseC.on = true
    try {
      gate.value = { needed: true, allowed: true, publicInvitePage: true }
      await completeJourney('p1')
      expect(mails.length).toBeGreaterThan(0)
      for (const m of mails) {
        expect(m.html).toContain('talk to your coach, Casey')
        expect(m.html).not.toContain('One-A-Day')
      }
    } finally {
      releaseC.on = false
    }
  })
})
