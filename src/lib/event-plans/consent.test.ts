import { describe, expect, it } from 'vitest'
import {
  TOKEN_RE, consentExpiresAt, consentExpiryDue, consentLinkState, consentReminderDue, consentTokenFor, eraseDue, hashToken, placeTokenFor, releaseDayKey,
} from './guest-consent'
import { promotionsFor } from './guests'

const DAY = 86_400_000
const ZONE = 'America/Chicago'
const EVENT_DAY = '2027-04-24'
const T0 = new Date('2027-03-01T15:00:00Z')

/**
 * A small in-memory guest list that applies the same guarded writes as the actions and the job:
 * confirm = updateMany where { id, consentTokenHash, consent: PENDING }; decline = delete + promote;
 * expiry = PENDING past its release time -> EXPIRED + CANCELLED + promote.
 */
type G = {
  id: string
  isMinor: boolean
  status: 'REGISTERED' | 'WAITLISTED' | 'CANCELLED'
  consent: 'NOT_NEEDED' | 'PENDING' | 'MISSING' | 'CONFIRMED' | 'DECLINED' | 'EXPIRED'
  consentRequestedAt: Date | null
  consentRequestCount: number
  consentTokenHash: string | null
  waitlistedAt: Date | null
  createdAt: Date
}
function world(capacity: number, guests: G[]) {
  const list = [...guests]
  const promote = () => {
    const reg = list.filter((g) => g.status === 'REGISTERED').length
    for (const id of promotionsFor({ capacity, registered: reg, waitlist: list.filter((g) => g.status === 'WAITLISTED') })) {
      list.find((g) => g.id === id)!.status = 'REGISTERED'
    }
  }
  return {
    list,
    request(id: string, at: Date) {
      const g = list.find((x) => x.id === id)!
      g.consentRequestCount++
      g.consentRequestedAt = at
      g.consent = 'PENDING'
      const raw = consentTokenFor({ id, consentRequestCount: g.consentRequestCount, consentRequestedAt: at })
      g.consentTokenHash = hashToken(raw)
      return raw
    },
    confirm(raw: string, now: Date): 'CONFIRMED' | 'ALREADY' | 'EXPIRED' | 'GONE' {
      const g = list.find((x) => x.consentTokenHash === hashToken(raw)) ?? null
      const state = consentLinkState(g, { now, eventDay: EVENT_DAY, zone: ZONE })
      if (state !== 'CONFIRM') return state
      // guarded write
      if (g!.consent !== 'PENDING') return 'ALREADY'
      g!.consent = 'CONFIRMED'
      return 'CONFIRMED'
    },
    decline(raw: string) {
      const i = list.findIndex((x) => x.consentTokenHash === hashToken(raw) && x.consent === 'PENDING')
      if (i < 0) return false
      list.splice(i, 1)
      promote()
      return true
    },
    expire(now: Date) {
      for (const g of list) {
        if (consentExpiryDue(g, { now, eventDay: EVENT_DAY, zone: ZONE })) {
          g.consent = 'EXPIRED'
          g.status = 'CANCELLED'
          g.consentTokenHash = null
        }
      }
      promote()
    },
  }
}
const guest = (id: string, over: Partial<G> = {}): G => ({
  id, isMinor: true, status: 'REGISTERED', consent: 'MISSING', consentRequestedAt: null, consentRequestCount: 0, consentTokenHash: null,
  waitlistedAt: null, createdAt: new Date(T0.getTime() - DAY), ...over,
})

describe('tokens', () => {
  it('round-trips: the hash of the emailed token finds the guest; tokens are 64 hex', () => {
    const raw = consentTokenFor({ id: 'g1', consentRequestCount: 1, consentRequestedAt: T0 })
    expect(TOKEN_RE.test(raw)).toBe(true)
    expect(hashToken(raw)).toHaveLength(64)
    expect(hashToken(raw)).not.toBe(raw)
    expect(consentTokenFor({ id: 'g1', consentRequestCount: 1, consentRequestedAt: T0 })).toBe(raw) // reminders resend the same link
    expect(placeTokenFor({ id: 'g1', createdAt: T0 })).not.toBe(raw)
  })
})

describe('expiry and the release day', () => {
  it('a link works on day 14 and has expired on day 15', () => {
    const g = { status: 'REGISTERED' as const, consent: 'PENDING' as const, consentRequestedAt: T0 }
    const ctx = (d: number) => ({ now: new Date(T0.getTime() + d * DAY - 60_000), eventDay: EVENT_DAY, zone: ZONE })
    expect(consentLinkState(g, ctx(14))).toBe('CONFIRM')
    expect(consentLinkState(g, ctx(15))).toBe('EXPIRED')
  })
  it('releases the day before the event when that is sooner than 14 days', () => {
    const req = new Date('2027-04-18T15:00:00Z')
    expect(releaseDayKey({ requestedAt: req, eventDay: EVENT_DAY, zone: ZONE })).toBe('2027-04-23')
    expect(consentExpiresAt({ requestedAt: req, eventDay: EVENT_DAY, zone: ZONE }).toISOString()).toBe('2027-04-24T05:00:00.000Z')
    expect(releaseDayKey({ requestedAt: T0, eventDay: EVENT_DAY, zone: ZONE })).toBe('2027-03-15')
  })
  it('reminds on day 3 and day 10, once each', () => {
    const g = { status: 'REGISTERED' as const, consent: 'PENDING' as const, consentRequestedAt: T0, consentRemindedAt: null as Date | null }
    const at = (d: number) => ({ now: new Date(T0.getTime() + d * DAY + 1000), eventDay: EVENT_DAY, zone: ZONE })
    expect(consentReminderDue(g, at(2))).toBeNull()
    expect(consentReminderDue(g, at(3))).toBe(3)
    expect(consentReminderDue({ ...g, consentRemindedAt: at(3).now }, at(4))).toBeNull()
    expect(consentReminderDue({ ...g, consentRemindedAt: at(3).now }, at(10))).toBe(10)
    expect(consentReminderDue({ ...g, consentRemindedAt: at(10).now }, at(11))).toBeNull()
  })
  it('erases 180 days after the event day', () => {
    expect(eraseDue({ eventDay: '2027-04-24', now: new Date('2027-10-20T00:00:00Z'), afterDays: 180 })).toBe(false)
    expect(eraseDue({ eventDay: '2027-04-24', now: new Date('2027-10-22T00:00:00Z'), afterDays: 180 })).toBe(true)
  })
})

describe('confirm and decline', () => {
  it('a second confirm is a no-op ("Already confirmed")', () => {
    const w = world(10, [guest('a')])
    const raw = w.request('a', T0)
    expect(w.confirm(raw, new Date(T0.getTime() + DAY))).toBe('CONFIRMED')
    expect(w.confirm(raw, new Date(T0.getTime() + DAY))).toBe('ALREADY')
  })
  it('a token for guest A cannot confirm guest B', () => {
    const w = world(10, [guest('a'), guest('b')])
    const rawA = w.request('a', T0)
    w.request('b', T0)
    expect(w.confirm(rawA, T0)).toBe('CONFIRMED')
    expect(w.list.find((g) => g.id === 'b')!.consent).toBe('PENDING')
    // A forged token for B made with a different count never matches.
    expect(w.confirm(consentTokenFor({ id: 'b', consentRequestCount: 7, consentRequestedAt: T0 }), T0)).toBe('GONE')
  })
  it('a new token kills the old one', () => {
    const w = world(10, [guest('a')])
    const old = w.request('a', T0)
    const fresh = w.request('a', new Date(T0.getTime() + 60_000))
    expect(old).not.toBe(fresh)
    expect(w.confirm(old, T0)).toBe('GONE')
    expect(w.confirm(fresh, new Date(T0.getTime() + 120_000))).toBe('CONFIRMED')
  })
  it('a decline deletes the guest and frees the place for the waiting list', () => {
    const w = world(1, [guest('a'), guest('w', { isMinor: false, status: 'WAITLISTED', consent: 'NOT_NEEDED', waitlistedAt: T0 })])
    const raw = w.request('a', T0)
    expect(w.decline(raw)).toBe(true)
    expect(w.list.map((g) => g.id)).toEqual(['w'])
    expect(w.list[0].status).toBe('REGISTERED')
  })
  it('expiry moves to EXPIRED and CANCELLED and promotes the waiting list', () => {
    const w = world(1, [guest('a'), guest('w', { isMinor: false, status: 'WAITLISTED', consent: 'NOT_NEEDED', waitlistedAt: T0 })])
    w.request('a', T0)
    w.expire(new Date(T0.getTime() + 13 * DAY))
    expect(w.list.find((g) => g.id === 'a')!.status).toBe('REGISTERED')
    w.expire(new Date(T0.getTime() + 15 * DAY))
    expect(w.list.find((g) => g.id === 'a')).toMatchObject({ status: 'CANCELLED', consent: 'EXPIRED' })
    expect(w.list.find((g) => g.id === 'w')!.status).toBe('REGISTERED')
  })
})
