import { describe, expect, it } from 'vitest'
import {
  MINORS_NEED_APPROVED_LEAD,
  MINORS_NEED_SAFEGUARDING_LEAD,
  SAFEGUARDING_LEAD_MINOR,
  SAFEGUARDING_LEAD_NOT_APPROVED,
  canCreateEvents,
  NOT_COACH_PEOPLE,
  canPlanEvent,
  checkSafeguardingLeadChoice,
  coachEventVisibleTo,
  coachPeopleError,
  coachPeopleFrom,
  filterToCoachPeople,
  isApprovedSafeguardingLead,
  isCoachEvent,
  minorsAllowedError,
  publicSignupState,
  signupApprovalState,
} from './coach-events'

const coach = { isAdmin: false, approvedAt: null, isMinor: false }
const approvedCoach = { isAdmin: false, approvedAt: new Date('2026-12-01'), isMinor: false }
const admin = { isAdmin: true, approvedAt: null, isMinor: false }
const minor = { isAdmin: false, approvedAt: new Date('2026-12-01'), isMinor: true }

describe('coach events: sign-up approval', () => {
  it('organization events need no approval', () => {
    expect(isCoachEvent({ coachUserId: null })).toBe(false)
    expect(signupApprovalState({ coachEvent: false, signupApprovedAt: null })).toBe('NOT_NEEDED')
  })
  it("a coach's page waits until an admin approves it", () => {
    expect(isCoachEvent({ coachUserId: 'u1' })).toBe(true)
    expect(signupApprovalState({ coachEvent: true, signupApprovedAt: null })).toBe('WAITING')
    expect(signupApprovalState({ coachEvent: true, signupApprovedAt: new Date() })).toBe('APPROVED')
  })
  it('the public page stays hidden ("Coming soon") until approved', () => {
    expect(publicSignupState({ open: true, approval: 'WAITING' })).toBe('COMING_SOON')
    expect(publicSignupState({ open: true, approval: 'APPROVED' })).toBe('OPEN')
    expect(publicSignupState({ open: true, approval: 'NOT_NEEDED' })).toBe('OPEN')
    expect(publicSignupState({ open: false, approval: 'APPROVED' })).toBe('CLOSED')
  })
})

describe('coach events: safeguarding lead', () => {
  it('approved = an adult admin or an adult with approval', () => {
    expect(isApprovedSafeguardingLead(admin)).toBe(true)
    expect(isApprovedSafeguardingLead(approvedCoach)).toBe(true)
    expect(isApprovedSafeguardingLead(coach)).toBe(false)
    expect(isApprovedSafeguardingLead(minor)).toBe(false)
  })
  it("a coach can't make themselves safeguarding lead without approval", () => {
    expect(checkSafeguardingLeadChoice({ candidate: coach, coachEvent: true, setterIsAdmin: false })).toBe(SAFEGUARDING_LEAD_NOT_APPROVED)
    expect(checkSafeguardingLeadChoice({ candidate: coach, coachEvent: false, setterIsAdmin: false })).toBe(SAFEGUARDING_LEAD_NOT_APPROVED)
    expect(checkSafeguardingLeadChoice({ candidate: approvedCoach, coachEvent: true, setterIsAdmin: false })).toBeNull()
    expect(checkSafeguardingLeadChoice({ candidate: admin, coachEvent: true, setterIsAdmin: false })).toBeNull()
  })
  it('on a coach event even an admin must pick an approved lead; on an organization event an admin may pick any adult', () => {
    expect(checkSafeguardingLeadChoice({ candidate: coach, coachEvent: true, setterIsAdmin: true })).toBe(SAFEGUARDING_LEAD_NOT_APPROVED)
    expect(checkSafeguardingLeadChoice({ candidate: coach, coachEvent: false, setterIsAdmin: true })).toBeNull()
  })
  it('never an under-18', () => {
    expect(checkSafeguardingLeadChoice({ candidate: minor, coachEvent: false, setterIsAdmin: true })).toBe(SAFEGUARDING_LEAD_MINOR)
  })
})

describe('coach events: under-18s', () => {
  it("an under-18 is refused on a coach's plan until an approved safeguarding lead is set", () => {
    expect(minorsAllowedError({ safeguardingLead: null, coachEvent: true })).toBe(MINORS_NEED_SAFEGUARDING_LEAD)
    expect(minorsAllowedError({ safeguardingLead: coach, coachEvent: true })).toBe(MINORS_NEED_APPROVED_LEAD)
    expect(minorsAllowedError({ safeguardingLead: approvedCoach, coachEvent: true })).toBeNull()
    expect(minorsAllowedError({ safeguardingLead: admin, coachEvent: true })).toBeNull()
  })
  it('every plan needs a safeguarding lead; an organization plan keeps the lead an admin picked', () => {
    expect(minorsAllowedError({ safeguardingLead: null, coachEvent: false })).toBe(MINORS_NEED_SAFEGUARDING_LEAD)
    expect(minorsAllowedError({ safeguardingLead: coach, coachEvent: false })).toBeNull()
  })
})

describe('coach events: who creates and plans', () => {
  it('admins and coaches create events; ambassadors never do', () => {
    expect(canCreateEvents({ isAdmin: true, isCoach: false, coachEventsOn: false })).toBe(true)
    expect(canCreateEvents({ isAdmin: false, isCoach: true, coachEventsOn: true })).toBe(true)
    expect(canCreateEvents({ isAdmin: false, isCoach: true, coachEventsOn: false })).toBe(false)
    expect(canCreateEvents({ isAdmin: false, isCoach: false, coachEventsOn: true })).toBe(false)
  })
  it("a coach can't plan an event that isn't theirs", () => {
    const base = { isAdmin: false, isCoach: true, viewerId: 'c1', coachEventsOn: true }
    expect(canPlanEvent({ ...base, coachUserId: 'c1' })).toBe(true)
    expect(canPlanEvent({ ...base, coachUserId: 'c2' })).toBe(false)
    expect(canPlanEvent({ ...base, coachUserId: null })).toBe(false)
    expect(canPlanEvent({ ...base, coachUserId: 'c1', coachEventsOn: false })).toBe(false)
    expect(canPlanEvent({ isAdmin: true, isCoach: false, viewerId: 'a1', coachUserId: 'c2', coachEventsOn: false })).toBe(true)
  })
})

describe('coach events: who sees an event (coachEventVisibleTo)', () => {
  it('organization events show to every coach', () => {
    expect(coachEventVisibleTo({ event: { coachUserId: null }, viewerId: 'c9' })).toBe(true)
  })
  it('a coach event shows to its own coach', () => {
    expect(coachEventVisibleTo({ event: { coachUserId: 'c1' }, viewerId: 'c1' })).toBe(true)
  })
  it('a coach event shows to coaches on its plan, never to other coaches', () => {
    const event = { coachUserId: 'c1', planPeopleIds: ['c1', 'c2', 'amb1'] }
    expect(coachEventVisibleTo({ event, viewerId: 'c2' })).toBe(true)
    expect(coachEventVisibleTo({ event, viewerId: 'c3' })).toBe(false)
    expect(coachEventVisibleTo({ event: { coachUserId: 'c1' }, viewerId: 'c3' })).toBe(false)
    expect(coachEventVisibleTo({ event: { coachUserId: 'c1', planPeopleIds: null }, viewerId: 'c3' })).toBe(false)
  })
})

describe("coach events: the coach's own people (lead and member pickers)", () => {
  const allowed = coachPeopleFrom({
    coachUserId: 'c1',
    ambassadorUserIds: ['amb1', null, 'amb2'],
    coachUserIds: ['c1', 'c2'],
    adminUserIds: ['a1'],
  })
  it('the coach, their approved ambassadors, other coaches and admins', () => {
    expect(Array.from(allowed).sort()).toEqual(['a1', 'amb1', 'amb2', 'c1', 'c2'])
  })
  it("pickers drop another coach's ambassadors and anyone else", () => {
    const adults = [{ id: 'c1' }, { id: 'amb1' }, { id: 'ambOther' }, { id: 'a1' }, { id: 'c2' }, { id: 'associate' }]
    expect(filterToCoachPeople(adults, allowed).map((a) => a.id)).toEqual(['c1', 'amb1', 'a1', 'c2'])
  })
  it('someone already on the plan still counts', () => {
    expect(filterToCoachPeople([{ id: 'ambOther' }], allowed, ['ambOther']).map((a) => a.id)).toEqual(['ambOther'])
    expect(coachPeopleError(['ambOther'], allowed, ['ambOther'])).toBeNull()
  })
  it('the server refuses a lead or member outside those people', () => {
    expect(coachPeopleError(['c1', 'amb1', 'a1'], allowed)).toBeNull()
    expect(coachPeopleError(['amb1', 'ambOther'], allowed)).toBe(NOT_COACH_PEOPLE)
    expect(coachPeopleError([null, undefined, ''], allowed)).toBeNull()
  })
})
