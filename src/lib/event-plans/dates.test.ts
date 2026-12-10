import { describe, expect, it } from 'vitest'
import { PHASES, daysToGo, dueFromOffset, dueInWords, offsetFromDue, offsetLabel, overdueWords, phaseOf, planMoves } from './dates'

describe('dueFromOffset / offsetFromDue', () => {
  it('counts whole days from the event day', () => {
    expect(dueFromOffset('2027-04-24', 0)).toBe('2027-04-24')
    expect(dueFromOffset('2027-04-24', -140)).toBe('2026-12-05')
    expect(dueFromOffset('2027-04-24', -54)).toBe('2027-03-01')
    expect(dueFromOffset('2027-04-24', 2)).toBe('2027-04-26')
  })
  it('crosses DST and year ends without drifting', () => {
    expect(dueFromOffset('2027-03-20', -7)).toBe('2027-03-13')
    expect(dueFromOffset('2027-01-02', -3)).toBe('2026-12-30')
  })
  it('is the inverse of offsetFromDue', () => {
    for (const n of [-157, -84, -1, 0, 1, 30]) {
      expect(offsetFromDue('2027-04-24', dueFromOffset('2027-04-24', n))).toBe(n)
    }
  })
})

describe('offsetLabel', () => {
  it('uses days under 8 weeks, so nothing rounded reads as exact', () => {
    expect(offsetLabel(-1)).toBe('The day before')
    expect(offsetLabel(0)).toBe('Event day')
    expect(offsetLabel(1)).toBe('The day after')
    expect(offsetLabel(2)).toBe('2 days after')
    expect(offsetLabel(-3)).toBe('3 days before')
    expect(offsetLabel(-7)).toBe('7 days before')
    expect(offsetLabel(14)).toBe('14 days after')
    expect(offsetLabel(-27)).toBe('27 days before')
    expect(offsetLabel(-30)).toBe('30 days before')
    expect(offsetLabel(40)).toBe('40 days after')
    expect(offsetLabel(-55)).toBe('55 days before')
  })
  it('uses whole weeks from 8 weeks out, and "about" when the days do not divide by 7', () => {
    expect(offsetLabel(-56)).toBe('8 weeks before')
    expect(offsetLabel(-84)).toBe('12 weeks before')
    expect(offsetLabel(-126)).toBe('18 weeks before')
    expect(offsetLabel(-57)).toBe('about 8 weeks before')
    expect(offsetLabel(-62)).toBe('about 8 weeks before')
    expect(offsetLabel(-130)).toBe('about 18 weeks before')
    expect(offsetLabel(-139)).toBe('about 19 weeks before')
    expect(offsetLabel(-155)).toBe('about 22 weeks before')
    expect(offsetLabel(60)).toBe('about 8 weeks after')
  })
  it('rounds down consistently and never overstates', () => {
    for (let n = 56; n <= 400; n++) {
      const m = /^(about )?(\d+) weeks before$/.exec(offsetLabel(-n))
      expect(m).not.toBeNull()
      expect(Number(m![2]) * 7).toBeLessThanOrEqual(n)
      expect(Boolean(m![1])).toBe(n % 7 !== 0)
    }
  })
})

describe('dueInWords / overdueWords', () => {
  it('uses one wording for day counts', () => {
    expect(dueInWords(37)).toBe('in 37 days')
    expect(dueInWords(2)).toBe('in 2 days')
    expect(dueInWords(1)).toBe('tomorrow')
    expect(dueInWords(0)).toBe('today')
    expect(dueInWords(-1)).toBe('1 day overdue')
    expect(dueInWords(-6)).toBe('6 days overdue')
    expect(overdueWords(6)).toBe('6 days overdue')
    expect(overdueWords(1)).toBe('1 day overdue')
    expect(overdueWords(0)).toBe('due today')
  })
})

describe('phaseOf', () => {
  it('matches the timeline buckets', () => {
    expect(phaseOf(-157)).toBe('months4')
    expect(phaseOf(-120)).toBe('months4')
    expect(phaseOf(-119)).toBe('months1to4')
    expect(phaseOf(-31)).toBe('months1to4')
    expect(phaseOf(-30)).toBe('lastMonth')
    expect(phaseOf(-8)).toBe('lastMonth')
    expect(phaseOf(-7)).toBe('finalWeek')
    expect(phaseOf(-2)).toBe('finalWeek')
    expect(phaseOf(-1)).toBe('dayBefore')
    expect(phaseOf(0)).toBe('eventDay')
    expect(phaseOf(3)).toBe('after')
  })
  it('agrees with PHASES ranges', () => {
    for (let n = -200; n <= 30; n++) {
      const p = PHASES.find((x) => n >= x.from && n <= x.to)
      expect(p?.key).toBe(phaseOf(n))
    }
  })
})

describe('daysToGo', () => {
  it('is 136 on 9 Dec 2026 for 24 Apr 2027', () => {
    expect(daysToGo('2027-04-24', '2026-12-09')).toBe(136)
    expect(daysToGo('2027-04-24', '2027-04-24')).toBe(0)
    expect(daysToGo('2027-04-24', '2027-04-26')).toBe(-2)
  })
})

describe('planMoves', () => {
  it('moves open items with an offset and leaves done or unanchored ones', () => {
    const moves = planMoves(
      [
        { id: 'a', ownerId: 'u1', dueOffsetDays: -14, done: false },
        { id: 'b', ownerId: 'u1', dueOffsetDays: -7, done: true },
        { id: 'c', ownerId: null, dueOffsetDays: null, done: false },
        { id: 'd', ownerId: 'u2', dueOffsetDays: 0, done: false },
      ],
      '2027-05-01'
    )
    expect(moves).toEqual([
      { id: 'a', ownerId: 'u1', newDue: '2027-04-17' },
      { id: 'd', ownerId: 'u2', newDue: '2027-05-01' },
    ])
  })
})

import { dayKeyInZone, fmtClock, fmtPlanTime, planZone, zoneLabel, zonedInstant } from './dates'

describe('plan time zone', () => {
  it('defaults to America/Chicago', () => {
    expect(planZone({ timeZone: null })).toBe('America/Chicago')
    expect(planZone({ timeZone: 'Not/AZone' })).toBe('America/Chicago')
    expect(planZone({ timeZone: 'Africa/Nairobi' })).toBe('Africa/Nairobi')
  })
  it('maps US zones to CT/ET/MT/PT', () => {
    expect(zoneLabel('America/Chicago', new Date('2026-12-15T12:00:00Z'))).toBe('CT')
    expect(zoneLabel('America/Chicago', new Date('2026-07-15T12:00:00Z'))).toBe('CT')
    expect(zoneLabel('America/New_York', new Date('2026-07-15T12:00:00Z'))).toBe('ET')
    expect(zoneLabel('America/Los_Angeles', new Date('2026-12-15T12:00:00Z'))).toBe('PT')
    expect(zoneLabel('Africa/Nairobi', new Date('2026-12-15T12:00:00Z'))).toMatch(/EAT|GMT\+3/)
  })
  it('formats clock times', () => {
    expect(fmtClock('18:00')).toBe('6 pm')
    expect(fmtClock('18:30')).toBe('6:30 pm')
    expect(fmtClock('00:00')).toBe('12 am')
    expect(fmtClock('12:05')).toBe('12:05 pm')
  })
  it('formats a plan time with day and zone', () => {
    expect(fmtPlanTime('18:00', 'America/Chicago')).toBe('6 pm CT')
    expect(fmtPlanTime('18:00', 'America/Chicago', '2026-12-15')).toBe('Tue 15 Dec · 6 pm CT')
  })
  it('finds the instant and today in a zone', () => {
    expect(zonedInstant('2026-12-15', '18:00', 'America/Chicago').toISOString()).toBe('2026-12-16T00:00:00.000Z')
    expect(zonedInstant('2026-07-15', '18:00', 'America/Chicago').toISOString()).toBe('2026-07-15T23:00:00.000Z')
    expect(dayKeyInZone('America/Chicago', new Date('2026-12-16T03:00:00Z'))).toBe('2026-12-15')
    expect(dayKeyInZone('Africa/Nairobi', new Date('2026-12-15T22:00:00Z'))).toBe('2026-12-16')
  })
})

describe('zoneLabel: fixed short names', () => {
  it('names the zones we serve', () => {
    expect(zoneLabel('Africa/Nairobi')).toBe('EAT')
    expect(zoneLabel('Africa/Harare')).toBe('CAT')
    expect(zoneLabel('Africa/Johannesburg')).toBe('SAST')
    expect(zoneLabel('Africa/Lagos')).toBe('WAT')
    expect(zoneLabel('Asia/Manila')).toBe('PHT')
  })
  it('London is GMT in winter and BST in summer', () => {
    expect(zoneLabel('Europe/London', new Date('2027-01-15T12:00:00Z'))).toBe('GMT')
    expect(zoneLabel('Europe/London', new Date('2027-07-15T12:00:00Z'))).toBe('BST')
  })
})
