import { beforeEach, describe, expect, it, vi } from 'vitest'
// Pause (Release 3) is tested in pause-policy.test.ts and collaboration-minor.test.ts; nobody here is paused.
vi.mock('@/lib/coach-path/paused', () => ({ refuseIfPaused: async () => null, pausedRefusalFor: async () => null }))

// Event plans Phase 3, staff guest actions (QA round 3):
// - N1: "Add even though the event is full" (overCapacity) is FULL access only, enforced on the server;
// - N3: cancelling an adult on the Guests tab can cancel the under-18s they signed up, too.
// Plan P1: Registration team (lead Rita = FULL, member Dev = DESK), event lead Ellen, 10 places, all taken.
const { state, db, notify } = vi.hoisted(() => {
  const state = { viewerId: 'rita', registered: 10, waiting: 0, guests: [] as Record<string, unknown>[] }
  const plan = {
    id: 'P1',
    eventLeadId: 'ellen',
    safeguardingLeadId: null,
    guestCapacity: 10,
    timeZone: 'America/Chicago',
    teams: [{ id: 'reg', name: 'Registration', handlesGuests: true, leadId: 'rita', members: [{ userId: 'rita' }, { userId: 'dev' }] }],
  }
  const db = {
    eventGuest: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.guests.find((g) => g.id === where.id) ?? null),
      findMany: vi.fn(async ({ where }: { where: { bookedById?: string } }) => state.guests.filter((g) => where.bookedById && g.bookedById === where.bookedById && g.status !== 'CANCELLED')),
      count: vi.fn(async ({ where }: { where: { status: string } }) => (where.status === 'WAITLISTED' ? state.waiting : state.registered)),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => ({ count: where.id.in.length })),
    },
    auditLog: { create: vi.fn(async () => ({})) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  }
  const notify = {
    sendCancelledByStaffEmail: vi.fn(async () => undefined),
    sendPromotionEmails: vi.fn(async () => undefined),
    sendGuestMail: vi.fn(async () => true),
    eraseGuestNotices: vi.fn(async () => 0),
    scrubLegacyLapsedNotices: vi.fn(async () => 0),
  }
  return { state, db, notify, plan }
})

vi.mock('@/lib/prisma', () => ({ prisma: db, default: db, withPushTag: (_t: string, fn: () => Promise<unknown>) => fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/event-plans/server', () => ({
  eventPlanningOn: vi.fn(async () => true),
  planViewerFromSession: vi.fn(async () => ({ userId: state.viewerId, isAdmin: false, isMinor: false, roleView: 'COACH', isImpersonating: false })),
  loadPlanAccess: vi.fn(async () => ({
    role: state.viewerId === 'rita' ? 'TEAM_LEAD' : 'MEMBER',
    plan: {
      id: 'P1', guestCapacity: 10, timeZone: 'America/Chicago',
      teams: [{ id: 'reg', name: 'Registration', handlesGuests: true, leadId: 'rita', members: [{ userId: 'rita' }, { userId: 'dev' }] }],
    },
  })),
}))
vi.mock('@/lib/event-plans/safeguarding-server', () => ({ minorIdsAmong: vi.fn(async () => new Set<string>()) }))
vi.mock('@/lib/event-plans/coach-events-server', () => ({ minorsAllowedOnPlan: vi.fn(async () => null) }))
vi.mock('@/lib/event-plans/guests-server', () => ({
  bookerNameFor: vi.fn(async () => null),
  bumpGuestSeq: vi.fn(async () => 1),
  emailEventFor: vi.fn(async () => ({ planId: 'P1', eventName: 'Summit', whenText: 'Sat', eventDay: '2027-04-24', zone: 'America/Chicago', location: null, priceNote: null, slug: null, replyTo: null })),
  guestTeamsOf: (teams: { name: string; handlesGuests: boolean; leadId: string; members: { userId: string }[] }[]) =>
    teams.map((t) => ({ leadId: t.leadId, memberIds: t.members.map((m) => m.userId) })),
  loadGuestList: vi.fn(async () => null),
  lockPlanGuests: vi.fn(async () => undefined),
  promoteWaitlist: vi.fn(async () => []),
  promotedWithTokens: vi.fn(() => []),
  registeredCount: vi.fn(async () => state.registered),
  suppressedAmong: vi.fn(async () => new Set<string>()),
}))
vi.mock('@/lib/event-plans/guest-notify', () => notify)

import { addGuest, cancelGuest, updateGuest } from './event-plan-guests'
import { OVER_CAPACITY_FULL_ONLY } from '@/lib/event-plans/guests'

const adult = { firstName: 'Ann', lastName: 'Lee', isMinor: false, email: 'ann@example.com' }

beforeEach(() => {
  vi.clearAllMocks()
  state.viewerId = 'rita'
  state.registered = 10
  state.waiting = 0
  state.guests = []
})

describe('addGuest overCapacity (QA N1)', () => {
  it('refuses the override for a DESK viewer calling the action directly, and saves nothing', async () => {
    state.viewerId = 'dev'
    const r = await addGuest('P1', { ...adult, overCapacity: true })
    expect(r).toEqual({ ok: false, error: OVER_CAPACITY_FULL_ONLY, field: 'overCapacity' })
    expect(db.eventGuest.create).not.toHaveBeenCalled()
  })

  it('lets a DESK viewer add a guest without the override: they go on the waiting list', async () => {
    state.viewerId = 'dev'
    const r = await addGuest('P1', { ...adult, overCapacity: false })
    expect(r).toMatchObject({ ok: true, data: { status: 'WAITLISTED' } })
  })

  it('lets a FULL viewer (guest-team lead) add past the limit', async () => {
    const r = await addGuest('P1', { ...adult, overCapacity: true })
    expect(r).toMatchObject({ ok: true, data: { status: 'REGISTERED' } })
    expect(db.eventGuest.create).toHaveBeenCalledTimes(1)
  })

  it('keeps a free place behind the waiting list unless FULL ticks the override (QA F5)', async () => {
    state.registered = 9
    state.waiting = 2
    expect(await addGuest('P1', { ...adult })).toMatchObject({ ok: true, data: { status: 'WAITLISTED' } })
    expect(await addGuest('P1', { ...adult, overCapacity: true })).toMatchObject({ ok: true, data: { status: 'REGISTERED' } })
  })
})

describe('cancelGuest with the children (QA N3)', () => {
  beforeEach(() => {
    state.guests = [
      { id: 'pam', planId: 'P1', firstName: 'Pam', isMinor: false, email: 'pam@example.com', status: 'REGISTERED', checkedInAt: null, bookedById: null },
      { id: 'kit', planId: 'P1', firstName: 'Kit', isMinor: true, parentEmail: 'pam@example.com', status: 'REGISTERED', checkedInAt: null, bookedById: 'pam' },
      { id: 'zoe', planId: 'P1', firstName: 'Zoe', isMinor: true, parentEmail: 'zed@example.com', status: 'REGISTERED', checkedInAt: null, bookedById: 'pam' },
    ]
  })

  it('cancels only the adult by default', async () => {
    const r = await cancelGuest('pam')
    expect(r).toEqual({ ok: true, data: { cancelled: 1 } })
    expect(db.eventGuest.updateMany.mock.calls[0][0].where.id.in).toEqual(['pam'])
  })

  it('cancels the children too when asked; the adult\'s email names the whole group (QA B6), another parent is told separately', async () => {
    const r = await cancelGuest('pam', { withChildren: true })
    expect(r).toEqual({ ok: true, data: { cancelled: 3 } })
    expect(db.eventGuest.updateMany.mock.calls[0][0].where.id.in).toEqual(['pam', 'kit', 'zoe'])
    expect(notify.sendCancelledByStaffEmail).toHaveBeenCalledWith('pam', expect.anything(), ['Kit', 'Zoe'])
    expect(notify.sendCancelledByStaffEmail).toHaveBeenCalledWith('zoe', expect.anything())
    expect(notify.sendCancelledByStaffEmail).toHaveBeenCalledTimes(2)
  })
})

describe('cancelGuest after another parent confirmed consent (QA C1)', () => {
  // Lu confirmed for Pia, so Pia's row says parentRelationship 'Parent'. She is still Lu's child, not Ned's.
  beforeEach(() => {
    state.guests = [
      { id: 'ned', planId: 'P1', firstName: 'Ned', isMinor: false, email: ' Ned@Example.com ', status: 'REGISTERED', checkedInAt: null, bookedById: null },
      { id: 'ana', planId: 'P1', firstName: 'Ana', isMinor: true, parentEmail: 'ned@example.com', parentRelationship: 'Parent', status: 'REGISTERED', checkedInAt: null, bookedById: 'ned' },
      { id: 'pia', planId: 'P1', firstName: 'Pia', isMinor: true, parentEmail: 'lu@example.com', parentRelationship: 'Parent', consent: 'CONFIRMED', status: 'REGISTERED', checkedInAt: null, bookedById: 'ned' },
    ]
  })

  it("Lu still gets Pia's cancellation; Ana (Ned's own, email matched after trim + lower-case) is only in Ned's email", async () => {
    expect(await cancelGuest('ned', { withChildren: true })).toEqual({ ok: true, data: { cancelled: 3 } })
    expect(notify.sendCancelledByStaffEmail).toHaveBeenCalledWith('ned', expect.anything(), ['Ana', 'Pia'])
    expect(notify.sendCancelledByStaffEmail).toHaveBeenCalledWith('pia', expect.anything())
    expect(notify.sendCancelledByStaffEmail).not.toHaveBeenCalledWith('ana', expect.anything())
    expect(notify.sendCancelledByStaffEmail).toHaveBeenCalledTimes(2)
  })
})

describe('updateGuest clears a pending Add request when the email changes (QA B3)', () => {
  beforeEach(() => {
    state.guests = [
      { id: 'ann', planId: 'P1', firstName: 'Ann', lastName: 'Lee', isMinor: false, email: 'ann@example.com', status: 'REGISTERED', consent: 'NOT_NEEDED', consentTokenHash: 'pending-add', bookedById: null },
    ]
  })
  const dataOf = () => (db.eventGuest.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data

  it('clears consentTokenHash on a new address, so changing it back cannot revive the old link', async () => {
    expect(await updateGuest('ann', { firstName: 'Ann', lastName: 'Lee', email: 'ann.new@example.com' })).toEqual({ ok: true })
    expect(dataOf()).toMatchObject({ email: 'ann.new@example.com', consentTokenHash: null })
  })

  it('keeps it when the address is unchanged (case and spaces ignored)', async () => {
    expect(await updateGuest('ann', { firstName: 'Ann', lastName: 'Lee', email: ' ANN@example.com ' })).toEqual({ ok: true })
    expect(dataOf()).not.toHaveProperty('consentTokenHash')
  })

  it('clears it when the address is removed', async () => {
    expect(await updateGuest('ann', { firstName: 'Ann', lastName: 'Lee', email: '' })).toEqual({ ok: true })
    expect(dataOf()).toMatchObject({ email: null, consentTokenHash: null })
  })
})
