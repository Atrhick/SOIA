import { describe, expect, it } from 'vitest'
import {
  WEEKLY_TARGETS, computeWeeklyOutreach, daysLeftText, historyText, ofTarget, weekRangeLabel, weekStartOf, weeklyEncouragement, weeklyTarget,
} from './weekly-outreach'
import { weekOf } from '@/lib/tasks/core'
import { businessDay } from './core'

// December 2026 is Central Standard Time (UTC-6). Sun Dec 6 - Sat Dec 12; Sun Dec 13 - Sat Dec 19.
const at = (iso: string) => new Date(iso)
const WED_NOON = at('2026-12-09T18:00:00Z') // Wed Dec 9, 12:00 pm Central

describe('weekly targets', () => {
  it('coach 7, ambassador 1', () => {
    expect(WEEKLY_TARGETS).toEqual({ COACH: 7, AMBASSADOR: 1 })
    expect(weeklyTarget('COACH')).toBe(7)
    expect(weeklyTarget('AMBASSADOR')).toBe(1)
  })
})

describe('week boundaries (Sunday to Saturday, US Central)', () => {
  it('Saturday 11:59 pm Central is still the old week; Sunday 12:00 am starts the new one', () => {
    expect(weekStartOf(at('2026-12-13T05:59:00Z'))).toBe('2026-12-06') // Sat Dec 12, 11:59 pm Central
    expect(weekStartOf(at('2026-12-13T06:00:00Z'))).toBe('2026-12-13') // Sun Dec 13, 12:00 am Central
  })

  it('uses Central, not UTC: Saturday 8 pm Central is already Sunday in UTC', () => {
    expect(weekStartOf(at('2026-12-13T02:00:00Z'))).toBe('2026-12-06')
  })

  it('works across the daylight-saving change (Sun Nov 1 2026)', () => {
    expect(weekStartOf(at('2026-11-01T04:59:00Z'))).toBe('2026-10-25') // Sat Oct 31, 11:59 pm CDT
    expect(weekStartOf(at('2026-11-01T05:00:00Z'))).toBe('2026-11-01') // Sun Nov 1, 12:00 am CDT
  })

  it('agrees with the tasks week helper (weekOf)', () => {
    for (const iso of ['2026-12-06T06:00:00Z', '2026-12-09T18:00:00Z', '2026-12-13T05:59:00Z', '2027-01-01T12:00:00Z']) {
      expect(weekStartOf(at(iso))).toBe(weekOf(businessDay(at(iso))).start)
    }
  })

  it('an invitation on Saturday night counts for that week, not the next', () => {
    const satNight = at('2026-12-13T05:59:00Z')
    const sunStart = at('2026-12-13T06:00:00Z')
    const sunday = computeWeeklyOutreach([satNight, sunStart], 'COACH', at('2026-12-13T15:00:00Z'))
    expect(sunday.weekStart).toBe('2026-12-13')
    expect(sunday.count).toBe(1)
    expect(sunday.history.at(-1)).toMatchObject({ weekStart: '2026-12-06', count: 1 })
  })
})

describe('computeWeeklyOutreach', () => {
  it('counts every invitation, not one per day', () => {
    const mon = ['2026-12-07T15:00:00Z', '2026-12-07T16:00:00Z', '2026-12-07T20:00:00Z'].map(at)
    const w = computeWeeklyOutreach(mon, 'COACH', WED_NOON)
    expect(w.count).toBe(3)
    expect(w.target).toBe(7)
    expect(w.met).toBe(false)
  })

  it('gives the week dates, days so far and days left', () => {
    const w = computeWeeklyOutreach([], 'COACH', WED_NOON)
    expect(w).toMatchObject({ weekStart: '2026-12-06', weekEnd: '2026-12-12', daysElapsed: 4, daysLeft: 4, count: 0 })
    expect(computeWeeklyOutreach([], 'COACH', at('2026-12-06T06:00:00Z'))).toMatchObject({ daysElapsed: 1, daysLeft: 7 })
    expect(computeWeeklyOutreach([], 'COACH', at('2026-12-13T05:59:00Z'))).toMatchObject({ daysElapsed: 7, daysLeft: 1 })
  })

  it('coach meets the target at 7 and can go past it', () => {
    const seven = Array.from({ length: 7 }, (_, i) => at(`2026-12-0${6 + (i % 3)}T15:0${i}:00Z`))
    expect(computeWeeklyOutreach(seven, 'COACH', WED_NOON)).toMatchObject({ count: 7, met: true })
    const nine = [...seven, at('2026-12-09T15:00:00Z'), at('2026-12-09T16:00:00Z')]
    expect(computeWeeklyOutreach(nine, 'COACH', WED_NOON)).toMatchObject({ count: 9, met: true })
  })

  it('ambassador meets the target at 1', () => {
    const w = computeWeeklyOutreach([at('2026-12-08T15:00:00Z')], 'AMBASSADOR', WED_NOON)
    expect(w).toMatchObject({ count: 1, target: 1, met: true })
  })

  it('someone who is both coach and ambassador gets the target of the view they are on', () => {
    const activity = [at('2026-12-07T15:00:00Z'), at('2026-12-08T15:00:00Z')]
    expect(computeWeeklyOutreach(activity, 'COACH', WED_NOON)).toMatchObject({ count: 2, target: 7, met: false })
    expect(computeWeeklyOutreach(activity, 'AMBASSADOR', WED_NOON)).toMatchObject({ count: 2, target: 1, met: true })
  })

  it('ignores activity after now', () => {
    expect(computeWeeklyOutreach([at('2026-12-10T15:00:00Z')], 'COACH', WED_NOON).count).toBe(0)
  })

  it('history: the 4 weeks before this one, oldest first, with met per week', () => {
    const activity = [
      at('2026-11-08T18:00:00Z'), // week of Nov 8: 1
      at('2026-11-22T18:00:00Z'), at('2026-11-23T18:00:00Z'), // week of Nov 22: 2
      at('2026-12-05T18:00:00Z'), // week of Nov 29: 1 (Sat Dec 5)
      at('2026-12-07T18:00:00Z'), // this week
      at('2026-10-20T18:00:00Z'), // too old for the row
    ]
    const w = computeWeeklyOutreach(activity, 'AMBASSADOR', WED_NOON)
    expect(w.history.map((h) => [h.weekStart, h.weekEnd, h.count, h.met])).toEqual([
      ['2026-11-08', '2026-11-14', 1, true],
      ['2026-11-15', '2026-11-21', 0, false],
      ['2026-11-22', '2026-11-28', 2, true],
      ['2026-11-29', '2026-12-05', 1, true],
    ])
    expect(w.count).toBe(1)
    expect(computeWeeklyOutreach(activity, 'AMBASSADOR', WED_NOON, { weeks: 2 }).history).toHaveLength(2)
  })
})

describe('words', () => {
  it('"5 of 7", "9 of 7"', () => {
    expect(ofTarget({ count: 5, target: 7 })).toBe('5 of 7')
    expect(ofTarget({ count: 9, target: 7 })).toBe('9 of 7')
  })

  it('days left', () => {
    expect(daysLeftText(3)).toBe('3 days left this week.')
    expect(daysLeftText(1)).toBe('Today is the last day of this week.')
  })

  it('encouragement for each case, never "streak"', () => {
    const lines = [
      weeklyEncouragement({ count: 0, target: 7 }),
      weeklyEncouragement({ count: 5, target: 7 }),
      weeklyEncouragement({ count: 7, target: 7 }),
      weeklyEncouragement({ count: 9, target: 7 }),
      weeklyEncouragement({ count: 0, target: 1 }),
      weeklyEncouragement({ count: 1, target: 1 }),
      weeklyEncouragement({ count: 3, target: 1 }),
    ]
    expect(lines[1]).toBe('2 more to reach 7 this week.')
    expect(lines[2]).toBe('You reached 7 this week.')
    expect(lines[3]).toMatch(/^You reached 7 this week/)
    expect(lines[5]).toMatch(/reached your goal/)
    for (const l of lines) expect(l.toLowerCase()).not.toMatch(/streak|in a row/)
  })

  it('history line and week labels', () => {
    expect(historyText([
      { weekStart: 'a', weekEnd: 'b', count: 7, met: true }, { weekStart: 'a', weekEnd: 'b', count: 5, met: false },
      { weekStart: 'a', weekEnd: 'b', count: 8, met: true }, { weekStart: 'a', weekEnd: 'b', count: 7, met: true },
    ])).toBe('Last 4 weeks: 7, 5, 8, 7')
    expect(weekRangeLabel('2026-12-06', '2026-12-12')).toBe('Dec 6 – 12')
    expect(weekRangeLabel('2026-11-29', '2026-12-05')).toBe('Nov 29 – Dec 5')
  })
})
