import { describe, expect, it } from 'vitest'
import { fmtNight, hostProblem, inviteProblem, isUpcoming, markRefusal, reminderDue, waitingForNight } from './practice-nights'

const start = new Date('2027-01-15T01:00:00Z') // Thu Jan 14, 7 pm Central
const night = { startsAt: start, minutes: 60, cancelledAt: null as Date | null, hostUserId: 'host' }

describe('practice night times', () => {
  it('US date style in each reader’s own zone', () => {
    expect(fmtNight(start, 'America/Chicago')).toBe('Thu, Jan 14, 7 pm CT')
    expect(fmtNight(start, 'America/New_York')).toBe('Thu, Jan 14, 8 pm ET')
    expect(fmtNight(new Date('2027-01-15T01:30:00Z'), 'America/Los_Angeles')).toBe('Thu, Jan 14, 5:30 pm PT')
    expect(fmtNight(start, 'Not/AZone')).toBe('Thu, Jan 14, 7 pm CT')
  })
  it('upcoming until it ends; a cancelled night is not', () => {
    expect(isUpcoming(night, new Date('2027-01-15T01:59:00Z'))).toBe(true)
    expect(isUpcoming(night, new Date('2027-01-15T02:00:00Z'))).toBe(false)
    expect(isUpcoming({ ...night, cancelledAt: new Date() }, new Date('2027-01-01'))).toBe(false)
  })
})

describe('who may host', () => {
  it('an active admin with no NOT_CLEAR check, or a Ready coach; never a login that is off or NOT_CLEAR', () => {
    expect(hostProblem({ active: true, isAdmin: true, readyCoach: false, notClear: false })).toBeNull()
    expect(hostProblem({ active: true, isAdmin: false, readyCoach: true, notClear: false })).toBeNull()
    expect(hostProblem({ active: true, isAdmin: false, readyCoach: false, notClear: false })).toMatch(/Ready coach/)
    expect(hostProblem({ active: true, isAdmin: true, readyCoach: false, notClear: true })).not.toBeNull()
    expect(hostProblem({ active: false, isAdmin: true, readyCoach: true, notClear: false })).not.toBeNull()
    expect(hostProblem(null)).not.toBeNull()
  })
})

describe('marking Done / Second try', () => {
  const inv = { coachUserId: 'coach' }
  const host = { userId: 'host', isAdmin: false }
  it('the host, from the start until 7 days after, for that night’s coaches only', () => {
    expect(markRefusal(host, night, inv, new Date('2027-01-15T00:59:00Z'))).toBe('TOO_EARLY')
    expect(markRefusal(host, night, inv, start)).toBeNull()
    expect(markRefusal(host, night, inv, new Date('2027-01-22T01:00:00Z'))).toBeNull()
    expect(markRefusal(host, night, inv, new Date('2027-01-22T01:00:01Z'))).toBe('TOO_LATE')
    expect(markRefusal(host, night, null, start)).toBe('NOT_INVITED')
    expect(markRefusal({ userId: 'other', isAdmin: false }, night, inv, start)).toBe('NOT_HOST')
    expect(markRefusal(host, { ...night, cancelledAt: start }, inv, start)).toBe('CANCELLED')
  })
  it('admins any time; nobody marks their own box', () => {
    expect(markRefusal({ userId: 'a', isAdmin: true }, night, inv, new Date('2026-01-01'))).toBeNull()
    expect(markRefusal({ userId: 'coach', isAdmin: true }, night, inv, start)).toBe('OWN')
  })
})

describe('the day-before reminder', () => {
  it('once, between 24 hours and 1 hour before', () => {
    const n = { ...night, reminderSentAt: null as Date | null }
    expect(reminderDue(n, new Date('2027-01-14T00:59:00Z'))).toBe(false)
    expect(reminderDue(n, new Date('2027-01-14T01:00:00Z'))).toBe(true)
    expect(reminderDue(n, new Date('2027-01-15T00:00:00Z'))).toBe(false)
    expect(reminderDue({ ...n, reminderSentAt: new Date() }, new Date('2027-01-14T12:00:00Z'))).toBe(false)
    expect(reminderDue({ ...n, cancelledAt: new Date() }, new Date('2027-01-14T12:00:00Z'))).toBe(false)
    expect(reminderDue({ ...n, hostUserId: null }, new Date('2027-01-14T12:00:00Z'))).toBe(false)
  })
})

describe('waiting coaches and invites', () => {
  const c = { practiceStatus: 'NOT_YET' as const, ready: false, notClear: false, paused: false, active: true, onUpcomingNight: false }
  it('waiting: not done, not Ready, not paused or NOT_CLEAR, login on, not on an upcoming night', () => {
    expect(waitingForNight(c)).toBe(true)
    expect(waitingForNight({ ...c, practiceStatus: 'SECOND_TRY' })).toBe(true)
    for (const over of [{ practiceStatus: 'DONE' as const }, { ready: true }, { notClear: true }, { paused: true }, { active: false }, { onUpcomingNight: true }]) expect(waitingForNight({ ...c, ...over })).toBe(false)
  })
  it('the host can’t also be invited; done, Ready, paused or off can’t be invited', () => {
    expect(inviteProblem(c, 'coach', 'coach')).toMatch(/host/)
    expect(inviteProblem(c, 'host', 'coach')).toBeNull()
    expect(inviteProblem({ ...c, practiceStatus: 'DONE' }, 'host', 'coach')).not.toBeNull()
    expect(inviteProblem({ ...c, paused: true }, 'host', 'coach')).not.toBeNull()
    expect(inviteProblem({ ...c, active: false }, 'host', 'coach')).not.toBeNull()
  })
})
