import { describe, expect, it } from 'vitest'
import { todayIn } from '@/lib/tasks/core'
import { decisionsForPost, nextCheckIn } from './status'

// The page works out "today" in the plan's zone (planToday = todayIn(zone, now)) and passes it to nextCheckIn.
// 2026-12-08 is a Tuesday. Check-in: Tuesdays 18:00.
const current = (zone: string, iso: string) => nextCheckIn(2, '18:00', todayIn(zone, new Date(iso)))

describe('the current check-in across time zones', () => {
  it('Chicago: stays on Tuesday from just after midnight to just before the next midnight', () => {
    expect(current('America/Chicago', '2026-12-08T06:00:00Z')).toBe('2026-12-08') // 00:00 CT
    expect(current('America/Chicago', '2026-12-09T00:30:00Z')).toBe('2026-12-08') // 18:30 CT, during the call
    expect(current('America/Chicago', '2026-12-09T03:00:00Z')).toBe('2026-12-08') // 21:00 CT, after the call
    expect(current('America/Chicago', '2026-12-09T05:59:00Z')).toBe('2026-12-08') // 23:59 CT
    expect(current('America/Chicago', '2026-12-09T06:00:00Z')).toBe('2026-12-15') // 00:00 CT Wednesday
  })
  it('Chicago: Monday late evening (already Tuesday in UTC) still points at Tuesday', () => {
    expect(current('America/Chicago', '2026-12-08T05:00:00Z')).toBe('2026-12-08') // 23:00 CT Monday
  })
  it('a zone east of UTC moves to next week at its own midnight, not UTC midnight', () => {
    // Tokyo is UTC+9: Tuesday ends at 15:00 UTC.
    expect(current('Asia/Tokyo', '2026-12-08T14:59:00Z')).toBe('2026-12-08')
    expect(current('Asia/Tokyo', '2026-12-08T15:00:00Z')).toBe('2026-12-15')
  })
  it('a zone west of Chicago keeps Tuesday after Chicago has moved on', () => {
    // 00:30 CT Wednesday = 22:30 PT Tuesday.
    expect(current('America/Chicago', '2026-12-09T06:30:00Z')).toBe('2026-12-15')
    expect(current('America/Los_Angeles', '2026-12-09T06:30:00Z')).toBe('2026-12-08')
  })
})

describe('decisionsForPost', () => {
  const d = (id: string, createdAt: string, decidedOn: string) => ({ id, createdAt: new Date(createdAt), decidedOn })
  const rows = [
    d('old', '2026-12-01T20:00:00Z', '2026-12-01'), // posted with last week's check-in
    d('thu', '2026-12-03T15:00:00Z', '2026-12-03'), // logged two days after last week's post
    d('backdated', '2026-12-07T15:00:00Z', '2026-11-30'), // logged this week with an older date
    d('today', '2026-12-08T23:30:00Z', '2026-12-08'),
  ]

  it('takes every decision logged since the previous post, whatever its date', () => {
    const prev = new Date('2026-12-02T02:00:00Z')
    expect(decisionsForPost(rows, prev).map((x) => x.id)).toEqual(['thu', 'backdated', 'today'])
  })
  it('takes every decision when nothing was posted before', () => {
    expect(decisionsForPost(rows, null).map((x) => x.id)).toEqual(['old', 'thu', 'backdated', 'today'])
  })
  it('lists them oldest first', () => {
    expect(decisionsForPost([...rows].reverse(), null).map((x) => x.id)).toEqual(['old', 'thu', 'backdated', 'today'])
  })
  it('leaves out a decision logged at the very moment of the previous post', () => {
    expect(decisionsForPost(rows, new Date('2026-12-08T23:30:00Z'))).toEqual([])
  })
})
