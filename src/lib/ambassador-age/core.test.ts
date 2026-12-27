import { describe, expect, it } from 'vitest'
import { ageCrossing, ageGroupLine, approvalAgeRefusal, parentAskNeeded, validYmd } from './core'

const now = new Date('2026-12-27T12:00:00Z')
const dob = (y: number, md = "06-01") => new Date(`${y}-${md}T12:00:00Z`)

describe('validYmd', () => {
  it('real days only', () => {
    expect(validYmd('2001-02-28')).toBe(true)
    expect(validYmd('2000-02-29')).toBe(true)
    expect(validYmd('2001-02-31')).toBe(false)
    expect(validYmd('2001-13-01')).toBe(false)
    expect(validYmd('2001-2-3')).toBe(false)
  })
})

describe('approvalAgeRefusal', () => {
  it('unknown age is refused', () => {
    expect(approvalAgeRefusal({ dateOfBirth: null, ageBand: null, parentAgreed: false }, 'Kai', now)).toContain("Add Kai's date of birth first")
  })
  it('under 18 needs the parent', () => {
    expect(approvalAgeRefusal({ dateOfBirth: dob(2010), ageBand: null, parentAgreed: false }, 'Kai', now)).toContain('under 18, and no parent has agreed yet')
    expect(approvalAgeRefusal({ dateOfBirth: dob(2010), ageBand: null, parentAgreed: true }, 'Kai', now)).toBeNull()
  })
  it('Get Involved band: an adult band passes; under 18 with consent passes, without it is refused', () => {
    expect(approvalAgeRefusal({ dateOfBirth: null, ageBand: 'AGE_18_24', parentAgreed: false }, 'Kai', now)).toBeNull()
    expect(approvalAgeRefusal({ dateOfBirth: null, ageBand: 'UNDER_18', parentAgreed: true }, 'Kai', now)).toBeNull()
    expect(approvalAgeRefusal({ dateOfBirth: null, ageBand: 'UNDER_18', parentAgreed: false }, 'Kai', now)).toContain('under 18')
  })
  it('a date of birth wins over the band', () => {
    expect(approvalAgeRefusal({ dateOfBirth: dob(2012), ageBand: 'AGE_18_24', parentAgreed: false }, 'Kai', now)).toContain('under 18')
  })
  it('adult by date of birth passes', () => {
    expect(approvalAgeRefusal({ dateOfBirth: dob(2000), ageBand: null, parentAgreed: false }, 'Kai', now)).toBeNull()
  })
})

describe('ageCrossing', () => {
  it('either direction, else null', () => {
    expect(ageCrossing(true, dob(2000), now)).toBe('TO_ADULT')
    expect(ageCrossing(false, dob(2010), now)).toBe('TO_MINOR')
    expect(ageCrossing(false, dob(2000), now)).toBeNull()
    expect(ageCrossing(true, dob(2010), now)).toBeNull()
    expect(ageCrossing(false, dob(2008, '12-28'), now)).toBe('TO_MINOR') // 18 tomorrow
    expect(ageCrossing(true, dob(2008, '12-27'), now)).toBe('TO_ADULT') // 18 today
  })
  it('label', () => expect(ageGroupLine('AGE_18_24')).toBe('Age group: 18 to 24'))
})

describe('parentAskNeeded (Edit shows the parent fields)', () => {
  const base = { minor: true, parentalConsentGiven: false, parentEmail: null as string | null, consent: null as null | 'WAITING' | 'EXPIRED' | 'GIVEN' | 'DECLINED' | 'CLOSED' }
  it('under 18, no parent: yes', () => expect(parentAskNeeded(base)).toBe(true))
  it('adults never', () => expect(parentAskNeeded({ ...base, minor: false })).toBe(false))
  it('parent on file but never asked, or only a closed request: yes', () => {
    expect(parentAskNeeded({ ...base, parentEmail: 'p@example.com' })).toBe(true)
    expect(parentAskNeeded({ ...base, parentEmail: 'p@example.com', consent: 'CLOSED' })).toBe(true)
  })
  it('a waiting/expired request (Send again), a yes or a no: no', () => {
    for (const consent of ['WAITING', 'EXPIRED', 'GIVEN', 'DECLINED'] as const) expect(parentAskNeeded({ ...base, parentEmail: 'p@example.com', consent })).toBe(false)
    expect(parentAskNeeded({ ...base, parentalConsentGiven: true })).toBe(false)
  })
})
