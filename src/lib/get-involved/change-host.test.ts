import { describe, expect, it } from 'vitest'
import { canChangeHost, canPickHost, hostFit, needsCheck, sortHosts, type HostToCheck } from './change-host'
import { buildIcs } from './call-tools'

// A Tuesday 7:00-7:15 pm Central (01:00 UTC Wednesday in winter).
const call = { startsAt: new Date('2027-01-13T01:00:00Z'), endsAt: new Date('2027-01-13T01:15:00Z') }
const host = (over: Partial<HostToCheck> = {}): HostToCheck => ({
  userId: 'h1', timezone: 'America/Chicago', meetingUrl: 'https://meet.example.com/h1',
  availability: [{ dayOfWeek: 2, startMinute: 18 * 60, endMinute: 20 * 60 }], blockedDays: [], ...over,
})

describe('how a host fits the call time', () => {
  it('free inside their weekly times', () => expect(hostFit(call, host(), [])).toBe('FREE'))
  it('busy with another call that overlaps (even by a minute) beats everything', () => {
    expect(hostFit(call, host({ meetingUrl: null }), [{ hostId: 'h1', startsAt: new Date('2027-01-13T01:14:00Z'), endsAt: new Date('2027-01-13T01:29:00Z') }])).toBe('BUSY_CALL')
    expect(hostFit(call, host(), [{ hostId: 'h1', startsAt: new Date('2027-01-13T01:15:00Z'), endsAt: new Date('2027-01-13T01:30:00Z') }])).toBe('FREE')
    expect(hostFit(call, host(), [{ hostId: 'other', startsAt: call.startsAt, endsAt: call.endsAt }])).toBe('FREE')
  })
  it('no meeting link (or not https) = no link', () => {
    expect(hostFit(call, host({ meetingUrl: null }), [])).toBe('NO_LINK')
    expect(hostFit(call, host({ meetingUrl: 'http://x.example.com' }), [])).toBe('NO_LINK')
  })
  it('a day off counts in the host’s own time zone', () => {
    expect(hostFit(call, host({ blockedDays: ['2027-01-12'] }), [])).toBe('DAY_OFF')
    expect(hostFit(call, host({ blockedDays: ['2027-01-13'] }), [])).toBe('FREE')
  })
  it('outside their times: wrong day, or the call runs past the end', () => {
    expect(hostFit(call, host({ availability: [{ dayOfWeek: 3, startMinute: 0, endMinute: 1440 }] }), [])).toBe('OUTSIDE_TIMES')
    expect(hostFit(call, host({ availability: [{ dayOfWeek: 2, startMinute: 18 * 60, endMinute: 19 * 60 + 10 }] }), [])).toBe('OUTSIDE_TIMES')
    expect(hostFit(call, host({ timezone: 'America/New_York' }), [])).toBe('OUTSIDE_TIMES') // 8 pm there
  })
})

describe('who can be picked', () => {
  it('busy with a call and no link never; day off and outside times only with the tick', () => {
    expect(canPickHost('FREE', false)).toBe(true)
    expect(canPickHost('BUSY_CALL', true)).toBe(false)
    expect(canPickHost('NO_LINK', true)).toBe(false)
    for (const f of ['DAY_OFF', 'OUTSIDE_TIMES'] as const) { expect(canPickHost(f, false)).toBe(false); expect(canPickHost(f, true)).toBe(true); expect(needsCheck(f)).toBe(true) }
    expect(needsCheck('FREE')).toBe(false)
  })
  it('free first, then the ones that need the tick, then the ones that can’t be picked', () => {
    const rows = sortHosts([{ name: 'Zed', fit: 'NO_LINK' as const }, { name: 'Ann', fit: 'BUSY_CALL' as const }, { name: 'Bo', fit: 'OUTSIDE_TIMES' as const }, { name: 'Cy', fit: 'FREE' as const }, { name: 'Al', fit: 'DAY_OFF' as const }])
    expect(rows.map((r) => r.name)).toEqual(['Cy', 'Al', 'Bo', 'Ann', 'Zed'])
  })
  it('only booked calls that have not started', () => {
    const now = new Date('2027-01-12T00:00:00Z')
    expect(canChangeHost({ status: 'BOOKED', startsAt: call.startsAt }, now)).toBe(true)
    expect(canChangeHost({ status: 'KEPT', startsAt: call.startsAt }, now)).toBe(false)
    expect(canChangeHost({ status: 'BOOKED', startsAt: call.startsAt }, new Date('2027-01-13T01:00:00Z'))).toBe(false)
  })
})

describe('the calendar file replaces the old entry', () => {
  it('same UID, the sequence goes up', () => {
    const a = buildIcs({ uid: 'discovery-c1@nowtransformed', ...call, title: 't', description: 'd', url: 'https://a.example.com', now: call.startsAt })
    const b = buildIcs({ uid: 'discovery-c1@nowtransformed', ...call, title: 't', description: 'd', url: 'https://b.example.com', now: call.startsAt, sequence: 1 })
    expect(a).toContain('UID:discovery-c1@nowtransformed\r\nSEQUENCE:0')
    expect(b).toContain('UID:discovery-c1@nowtransformed\r\nSEQUENCE:1')
  })
})
