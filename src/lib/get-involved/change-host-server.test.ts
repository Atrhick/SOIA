import { beforeEach, describe, expect, it, vi } from 'vitest'

const { state, db, mailbox } = vi.hoisted(() => {
  const state = {
    call: null as null | Record<string, unknown>,
    hosts: [] as { userId: string; displayName: string; timezone: string; meetingUrl: string | null; availability: unknown[]; id: string }[],
    busy: [] as { hostId: string; startsAt: Date; endsAt: Date }[],
    audits: [] as Record<string, unknown>[],
    bells: [] as Record<string, unknown>[],
  }
  const db: Record<string, unknown> = {
    discoveryCall: {
      findUnique: async () => (state.call ? { ...state.call, prospect: { ...(state.call.prospect as object) } } : null),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const c = state.call!
        if (c.id !== where.id || c.status !== where.status || c.hostId !== where.hostId) return { count: 0 }
        c.hostId = data.hostId; c.meetingUrl = data.meetingUrl; c.calendarSequence = (c.calendarSequence as number) + 1
        return { count: 1 }
      },
    },
    discoveryHost: { findUnique: async ({ where }: { where: { userId: string } }) => state.hosts.find((h) => h.userId === where.userId) ?? null },
    auditLog: { create: async ({ data }: { data: Record<string, unknown> }) => { state.audits.push(data); return data } },
    adminNotification: { create: async ({ data }: { data: Record<string, unknown> }) => { state.bells.push(data); return data } },
    $executeRaw: async () => 0,
  }
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db)
  return { state, db, mailbox: [] as { to: string; subject: string }[] }
})

vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async (m: { to: string; subject: string }) => { mailbox.push(m); return { sent: true } }) }))
vi.mock('@/lib/push', () => ({ sendPushToUser: vi.fn(async () => 1) }))
vi.mock('./server', () => ({
  eligibleHosts: async () => state.hosts,
  busyBlocks: async () => state.busy,
  journeyUrl: (t: string) => `https://app.example.com/discovery/${t}`,
  callsPathFor: (role: string) => (role === 'COACH' ? '/coach/discovery-calls' : '/admin/discovery-calls'),
  userDisplayName: async (id: string) => ({ first: id, full: `Host ${id}`, email: `${id}@example.com`, role: id === 'admin1' ? 'ADMIN' : 'COACH', tz: 'America/Chicago' }),
}))
vi.mock('./discovery-slots', () => ({ blockedDaysByUser: async () => new Map(), lockBookings: async () => undefined }))

import { changeHost, hostOptionsFor } from './change-host-server'

const now = new Date('2027-01-10T00:00:00Z')
const tue7pm = { startsAt: new Date('2027-01-13T01:00:00Z'), endsAt: new Date('2027-01-13T01:15:00Z') }
const win = [{ dayOfWeek: 2, startMinute: 18 * 60, endMinute: 20 * 60 }]

beforeEach(() => {
  mailbox.length = 0
  state.audits = []; state.bells = []; state.busy = []
  state.call = { id: 'c1', status: 'BOOKED', hostId: 'old', meetingUrl: 'https://meet.example.com/old', calendarSequence: 0, timezone: 'America/Chicago', ...tue7pm,
    prospect: { id: 'p1', firstName: 'Robin', lastName: 'Teen', email: 'robin@example.com', phone: null, ageRange: 'UNDER_18', parentName: 'Pat Parent', parentEmail: 'pat@example.com', parentPhone: null, journeyToken: 'tok1234567890abcdef' } }
  state.hosts = [
    { id: 'dh1', userId: 'free', displayName: 'Free Host', timezone: 'America/Chicago', meetingUrl: 'https://meet.example.com/free', availability: win },
    { id: 'dh2', userId: 'busy', displayName: 'Busy Host', timezone: 'America/Chicago', meetingUrl: 'https://meet.example.com/busy', availability: win },
    { id: 'dh3', userId: 'nolink', displayName: 'No Link', timezone: 'America/Chicago', meetingUrl: null, availability: win },
    { id: 'dh4', userId: 'outside', displayName: 'Outside Times', timezone: 'America/Chicago', meetingUrl: 'https://meet.example.com/out', availability: [] },
  ]
  state.busy = [{ hostId: 'busy', ...tue7pm }]
})

describe('change host', () => {
  it('lists the other allowed hosts with how they fit, free first', async () => {
    const r = await hostOptionsFor('c1', now)
    expect(r!.options.map((o) => [o.userId, o.fit])).toEqual([['free', 'FREE'], ['outside', 'OUTSIDE_TIMES'], ['busy', 'BUSY_CALL'], ['nolink', 'NO_LINK']])
  })
  it('a free host: one write, the new link, the sequence goes up, audit row; the teen, the parent and both hosts are told', async () => {
    expect(await changeHost('c1', { hostUserId: 'free', checked: false, expectedHostId: 'old' }, 'admin1', now)).toEqual({ ok: true })
    expect(state.call).toMatchObject({ hostId: 'free', meetingUrl: 'https://meet.example.com/free', calendarSequence: 1 })
    expect(state.audits[0]).toMatchObject({ action: 'DISCOVERY_CALL_HOST_CHANGED', entityId: 'c1' })
    expect(mailbox.map((m) => m.to).sort()).toEqual(['free@example.com', 'old@example.com', 'pat@example.com', 'robin@example.com'])
    expect(mailbox.find((m) => m.to === 'robin@example.com')!.subject).toBe('Your discovery call is now with Host free')
    expect(mailbox.find((m) => m.to === 'old@example.com')!.subject).toMatch(/given to another host/)
    expect(state.bells.map((b) => b.userId).sort()).toEqual(['free', 'old'])
  })
  it('refuses busy, no link, outside times without the tick, a host not allowed, and a stale page', async () => {
    expect(await changeHost('c1', { hostUserId: 'busy', checked: true, expectedHostId: 'old' }, 'a', now)).toEqual({ ok: false, error: 'BUSY' })
    expect(await changeHost('c1', { hostUserId: 'nolink', checked: true, expectedHostId: 'old' }, 'a', now)).toEqual({ ok: false, error: 'NO_LINK' })
    expect(await changeHost('c1', { hostUserId: 'outside', checked: false, expectedHostId: 'old' }, 'a', now)).toEqual({ ok: false, error: 'NEEDS_CHECK' })
    expect(await changeHost('c1', { hostUserId: 'someone', checked: true, expectedHostId: 'old' }, 'a', now)).toEqual({ ok: false, error: 'NOT_ALLOWED' })
    expect(await changeHost('c1', { hostUserId: 'free', checked: false, expectedHostId: 'other' }, 'a', now)).toEqual({ ok: false, error: 'CHANGED' })
    expect(state.call!.hostId).toBe('old')
    expect(mailbox).toHaveLength(0)
  })
  it('outside times with the tick goes through', async () => {
    expect(await changeHost('c1', { hostUserId: 'outside', checked: true, expectedHostId: 'old' }, 'a', now)).toEqual({ ok: true })
  })
  it('past or cancelled calls can’t change', async () => {
    state.call!.status = 'CANCELLED'
    expect(await changeHost('c1', { hostUserId: 'free', checked: false, expectedHostId: 'old' }, 'a', now)).toEqual({ ok: false, error: 'GONE' })
    expect(await hostOptionsFor('c1', now)).toBeNull()
  })
})
