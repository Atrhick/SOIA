import { describe, expect, it } from 'vitest'
import { approvalAgeRefusal } from '@/lib/ambassador-age/core'
import { approvalBlocked } from '@/lib/ambassador-consent/core'
import {
  DAY_MS, activationDecision, allDone, ambassadorStatusLabel, coachTalkedLabel, doneCount, isQuiet, meetingLine, mergeFacts, nextStep,
  noContactDue, noFacts, talkedByMessages, NO_GROUP_LINE, type StepFacts,
} from './core'

const all: StepFacts = { COACH_TALK: true, FIRST_MEETING: true, FIRST_LESSON: true }
const now = new Date('2027-01-10T12:00:00Z')
const start = new Date('2027-01-01T00:00:00Z')
const yearsAgo = (n: number) => new Date(Date.UTC(now.getUTCFullYear() - n, 0, 1))

describe('the three steps', () => {
  it('counts and finds the next step in order', () => {
    expect(doneCount(noFacts())).toBe(0)
    expect(nextStep(noFacts())).toBe('COACH_TALK')
    expect(nextStep({ ...noFacts(), COACH_TALK: true })).toBe('FIRST_MEETING')
    expect(nextStep({ COACH_TALK: true, FIRST_MEETING: false, FIRST_LESSON: true })).toBe('FIRST_MEETING')
    expect(nextStep(all)).toBeNull()
    expect(allDone(all)).toBe(true)
  })
  it('never takes a saved tick back', () => {
    expect(mergeFacts({ COACH_TALK: true }, noFacts()).COACH_TALK).toBe(true)
    expect(mergeFacts({}, { ...noFacts(), FIRST_LESSON: true }).FIRST_LESSON).toBe(true)
  })
  it('talk to your coach needs messages from both the coach and the ambassador, nobody else', () => {
    expect(talkedByMessages(['coach', 'amb'], 'coach', 'amb')).toBe(true)
    expect(talkedByMessages(['coach'], 'coach', 'amb')).toBe(false)
    expect(talkedByMessages(['amb', 'parent'], 'coach', 'amb')).toBe(false) // the parent's message never counts
    expect(talkedByMessages(['amb'], 'amb', 'amb')).toBe(false)
    expect(talkedByMessages(['coach', 'amb'], null, 'amb')).toBe(false)
  })
  it("the coach's button says the parent was included for 17 and under", () => {
    expect(coachTalkedLabel(true)).toBe("We've talked, with their parent included")
    expect(coachTalkedLabel(false)).toBe("We've talked")
  })
  it('no group or date: no blank date', () => {
    expect(meetingLine(null)).toBe(NO_GROUP_LINE)
    expect(meetingLine({ when: 'Tue, Jan 12, 6:00 PM' })).toBe('Your first group meeting: Tue, Jan 12, 6:00 PM')
  })
  it('ambassadors and parents see Getting started / Active', () => {
    expect(ambassadorStatusLabel('PENDING')).toBe('Getting started')
    expect(ambassadorStatusLabel('APPROVED')).toBe('Active')
    expect(ambassadorStatusLabel('ON_HOLD')).toBe('On hold')
  })
})

describe('becoming Active', () => {
  const refusal = (a: { dob: Date | null; band?: 'UNDER_18' | 'AGE_18_24' | null; parentAgreed?: boolean; consent?: { givenAt: Date | null; declinedAt: Date | null; closedAt: Date | null } | null }) =>
    approvalBlocked(a.consent ?? null, 'Robin') ?? approvalAgeRefusal({ dateOfBirth: a.dob, ageBand: a.band ?? null, parentAgreed: !!a.parentAgreed }, 'Robin', now)

  it('an adult who finishes all three becomes Active', () => {
    expect(activationDecision('PENDING', all, refusal({ dob: yearsAgo(20) }))).toEqual({ kind: 'APPROVE' })
  })
  it('a 17-year-old without a parent yes stays Getting started, with the reason', () => {
    const d = activationDecision('PENDING', all, refusal({ dob: yearsAgo(17) }))
    expect(d.kind).toBe('BLOCKED')
    if (d.kind === 'BLOCKED') expect(d.reason).toMatch(/under 18/)
  })
  it('a 17-year-old whose consent email has no yes stays Getting started', () => {
    const d = activationDecision('PENDING', all, refusal({ dob: yearsAgo(17), parentAgreed: false, consent: { givenAt: null, declinedAt: null, closedAt: null } }))
    expect(d.kind).toBe('BLOCKED')
  })
  it('unknown age stays Getting started, and the reason asks for the date of birth', () => {
    const d = activationDecision('PENDING', all, refusal({ dob: null }))
    expect(d.kind).toBe('BLOCKED')
    if (d.kind === 'BLOCKED') expect(d.reason).toMatch(/date of birth/)
  })
  it('an under-18 with a parent yes becomes Active', () => {
    expect(activationDecision('PENDING', all, refusal({ dob: yearsAgo(16), parentAgreed: true }))).toEqual({ kind: 'APPROVE' })
  })
  it('On hold, Inactive, Completed and Active never change', () => {
    for (const s of ['ON_HOLD', 'INACTIVE', 'COMPLETED', 'APPROVED']) expect(activationDecision(s, all, null)).toEqual({ kind: 'NONE' })
  })
  it('nothing happens until all three are done', () => {
    expect(activationDecision('PENDING', { ...all, FIRST_LESSON: false }, null)).toEqual({ kind: 'NONE' })
  })
  it('people from before the start are quiet', () => {
    expect(isQuiet(new Date('2026-12-01'), start)).toBe(true)
    expect(isQuiet(new Date('2027-01-02'), start)).toBe(false)
  })
})

describe('the 3-day alert', () => {
  const base = { status: 'PENDING', createdAt: new Date('2027-01-02T00:00:00Z'), coachSince: new Date(now.getTime() - 3 * DAY_MS), noContactAlertAt: null }
  it('fires 3 days after this coach was given them, with no talk yet', () => {
    expect(noContactDue(base, false, start, now)).toBe(true)
  })
  it('counts from when this coach was given them, not from joining: a coach change on day 2 restarts it', () => {
    expect(noContactDue({ ...base, coachSince: new Date(now.getTime() - 1 * DAY_MS) }, false, start, now)).toBe(false)
  })
  it('never after a talk, twice, for older people, or for On hold / Inactive / Completed', () => {
    expect(noContactDue(base, true, start, now)).toBe(false)
    expect(noContactDue({ ...base, noContactAlertAt: now }, false, start, now)).toBe(false)
    expect(noContactDue({ ...base, createdAt: new Date('2026-12-01') }, false, start, now)).toBe(false)
    for (const status of ['ON_HOLD', 'INACTIVE', 'COMPLETED']) expect(noContactDue({ ...base, status }, false, start, now)).toBe(false)
    expect(noContactDue({ ...base, status: 'APPROVED' }, false, start, now)).toBe(true)
  })
  it('no coach clock, no alert (the "Needs a coach" list covers people with no coach)', () => {
    expect(noContactDue({ ...base, coachSince: null }, false, start, now)).toBe(false)
  })
})
