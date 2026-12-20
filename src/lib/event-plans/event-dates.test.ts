// The server's own zone must not matter: run these with the process in New York (set before any date code runs).
process.env.TZ = 'America/New_York'

import { describe, expect, it } from 'vitest'
import {
  PLAN_DEFAULT_ZONE,
  dayKeyInZone,
  eventClockText,
  eventInputToStored,
  eventInstant,
  eventNowKey,
  eventStoredToInput,
  eventZone,
} from './dates'

// eventDayKey in server.ts (not imported: it pulls in Prisma) reads the day the same way.
const eventDayKey = (d: Date) => d.toISOString().slice(0, 10)

describe('event form dates (stored as typed, in the event zone)', () => {
  it('the process really is in New York for these tests', () => {
    // A bare datetime-local string is read in the process zone: that is the bug the helpers avoid.
    expect(new Date('2027-04-24T08:00').getTime()).toBe(Date.UTC(2027, 3, 24, 12, 0))
  })

  it('save, pre-fill and re-save keep the same stored instant', () => {
    const typed = '2027-04-24T08:00'
    const first = eventInputToStored(typed)!
    expect(first.toISOString()).toBe('2027-04-24T08:00:00.000Z')
    const prefill = eventStoredToInput(first)
    expect(prefill).toBe(typed)
    const second = eventInputToStored(prefill)!
    expect(second.getTime()).toBe(first.getTime())
    // And through the ISO string the page sends to the browser.
    expect(eventInputToStored(eventStoredToInput(first.toISOString()))!.getTime()).toBe(first.getTime())
  })

  it('a late-evening time keeps its day (no slide across midnight)', () => {
    const stored = eventInputToStored('2027-04-24T23:30')!
    expect(eventDayKey(stored)).toBe('2027-04-24')
    expect(eventStoredToInput(stored)).toBe('2027-04-24T23:30')
  })

  it('accepts seconds, rejects junk and impossible days', () => {
    expect(eventInputToStored('2027-04-24T08:00:00')!.toISOString()).toBe('2027-04-24T08:00:00.000Z')
    expect(eventInputToStored('')).toBeNull()
    expect(eventInputToStored('tomorrow')).toBeNull()
    expect(eventInputToStored('2027-02-31T08:00')).toBeNull()
    expect(eventInputToStored('2027-04-24T25:00')).toBeNull()
  })

  it('reads back as the same wall clock, with the event zone label', () => {
    const stored = eventInputToStored('2027-04-24T08:00')!
    expect(eventClockText(stored, 'America/Los_Angeles')).toBe('8 am PT')
    expect(eventClockText(stored, eventZone(null))).toBe('8 am CT')
    // The real moment: 8 am PDT = 15:00 UTC; 8 am CDT = 13:00 UTC.
    expect(eventInstant(stored, 'America/Los_Angeles').toISOString()).toBe('2027-04-24T15:00:00.000Z')
    expect(eventInstant(stored, PLAN_DEFAULT_ZONE).toISOString()).toBe('2027-04-24T13:00:00.000Z')
  })

  it('event zone: the plan zone, else the app default', () => {
    expect(eventZone({ timeZone: 'America/Los_Angeles' })).toBe('America/Los_Angeles')
    expect(eventZone({ timeZone: null })).toBe(PLAN_DEFAULT_ZONE)
    expect(eventZone(undefined)).toBe(PLAN_DEFAULT_ZONE)
  })

  it('"now" as a wall clock in the event zone, comparable with the stored string', () => {
    const now = new Date('2027-04-24T14:59:00Z') // 7:59 am PDT
    expect(eventNowKey('America/Los_Angeles', now)).toBe('2027-04-24T07:59')
    expect(dayKeyInZone('America/Los_Angeles', now)).toBe('2027-04-24')
    const stored = eventInputToStored('2027-04-24T08:00')!
    expect(eventStoredToInput(stored) < eventNowKey('America/Los_Angeles', now)).toBe(false) // not started
    expect(eventStoredToInput(stored) < eventNowKey('America/Los_Angeles', new Date('2027-04-24T15:01:00Z'))).toBe(true)
  })
})

import { eventListClock, isUpcomingEvent, upcomingQueryFrom } from './dates'

describe('upcoming events (stored as wall clock in the event zone)', () => {
  // 2026-12-10 20:00 UTC = 14:00 in Chicago, 12:00 in Los Angeles.
  const now = new Date('2026-12-10T20:00:00Z')
  it('compares the wall clock in the event zone, not UTC', () => {
    // 15:00 Chicago wall clock is still ahead, though "15:00Z" is before now in UTC terms.
    expect(isUpcomingEvent({ startDate: '2026-12-10T15:00:00.000Z', plan: null }, now)).toBe(true)
    expect(isUpcomingEvent({ startDate: '2026-12-10T13:00:00.000Z', plan: null }, now)).toBe(false)
    expect(isUpcomingEvent({ startDate: '2026-12-10T12:30:00.000Z', plan: { timeZone: 'America/Los_Angeles' } }, now)).toBe(true)
    expect(isUpcomingEvent({ startDate: '2026-12-10T11:30:00.000Z', plan: { timeZone: 'America/Los_Angeles' } }, now)).toBe(false)
  })
  it('queries wide enough for any zone', () => {
    expect(now.getTime() - upcomingQueryFrom(now).getTime()).toBeGreaterThanOrEqual(14 * 3600 * 1000)
  })
})

describe('eventListClock', () => {
  it('shows no time for midnight (old date-only events)', () => {
    expect(eventListClock('2025-11-28T00:00:00.000Z', 'America/Chicago')).toBe('')
  })
  it('shows the clock otherwise', () => {
    expect(eventListClock('2027-04-24T08:00:00.000Z', 'America/Los_Angeles')).toMatch(/^8\sam\sPT$/)
  })
})
