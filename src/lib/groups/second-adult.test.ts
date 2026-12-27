import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { SECOND_ADULT_NOT_ALLOWED, groupAdultsLine, secondAdultProblem, secondAdultRequired } from './second-adult'
import { chatUserIds, type AmbLite } from './members'
import { calendarUserIds } from './sync-server'
import { directThreadAllowed, type MinorLink } from '@/lib/messaging/minor-dm'
import { dmEmail } from '@/lib/messaging/display-name'

describe('when a second adult is needed (QA rules, part 3)', () => {
  it("a coach's first group needs one, archived groups count as had", () => {
    expect(secondAdultRequired({ hadGroupBefore: false, anyUnder18: false })).toBe(true)
    expect(secondAdultRequired({ hadGroupBefore: true, anyUnder18: false })).toBe(false)
  })
  it('any new group with an under-18 needs one, whoever the coach is', () => {
    expect(secondAdultRequired({ hadGroupBefore: true, anyUnder18: true })).toBe(true)
  })
})

describe('who can be the second adult', () => {
  const base = { userId: 'u2', active: true, isAdmin: false, readyCoach: true }
  it('a Ready coach or an admin', () => {
    expect(secondAdultProblem(base, 'coach')).toBeNull()
    expect(secondAdultProblem({ ...base, readyCoach: false, isAdmin: true }, 'coach')).toBeNull()
  })
  it('never the group’s own coach, even if Ready or an admin', () => {
    expect(secondAdultProblem({ ...base, userId: 'coach', isAdmin: true }, 'coach')).toBe(SECOND_ADULT_NOT_ALLOWED)
  })
  it('not a coach who is not Ready, an inactive login, or nobody', () => {
    expect(secondAdultProblem({ ...base, readyCoach: false }, 'coach')).toBe(SECOND_ADULT_NOT_ALLOWED)
    expect(secondAdultProblem({ ...base, active: false }, 'coach')).toBe(SECOND_ADULT_NOT_ALLOWED)
    expect(secondAdultProblem(null, 'coach')).toBe(SECOND_ADULT_NOT_ALLOWED)
  })
})

describe('what ambassadors and parents see', () => {
  it('names both adults', () => {
    expect(groupAdultsLine('Casey Coach', 'Sam Second')).toBe('Led by Casey Coach with Sam Second')
    expect(groupAdultsLine('Casey Coach', null)).toBe('Led by Casey Coach')
    expect(groupAdultsLine(null, null)).toBeNull()
  })
})

const now = new Date('2026-12-26T12:00:00Z')
const kid: AmbLite = {
  id: 'a1', userId: 'minor', parentUserId: 'parent', dateOfBirth: new Date('2012-05-01'),
  parentFirstName: 'Pat', parentLastName: 'Parent', parentEmail: 'pat@example.com', parentPhone: null,
}

describe('chat and calendar seats', () => {
  it('the second adult is in the chat and on the invites', () => {
    expect(chatUserIds('coach', [kid], now, 'second')).toEqual(['coach', 'second', 'minor', 'parent'])
    expect(calendarUserIds([kid], 'second')).toEqual(['minor', 'second'])
  })
  it('without one, nothing changes', () => {
    expect(chatUserIds('coach', [kid], now)).toEqual(['coach', 'minor', 'parent'])
    expect(calendarUserIds([kid])).toEqual(['minor'])
  })
})

describe('sharing the group chat gives no private route to an under-18', () => {
  // The minor's coach is read from Ambassador.coachId (minor-dm-server minorLinks), never from groups.
  const link: MinorLink = { userId: 'minor', coachUserId: 'coach', parentUserId: 'parent' }
  const admins = new Set<string>()
  it('a second adult (not an admin) cannot hold a private conversation with the minor', () => {
    expect(directThreadAllowed(['second', 'minor'], [link], admins)).toBe(false)
    expect(directThreadAllowed(['second', 'minor', 'parent'], [link], admins)).toBe(false)
    expect(directThreadAllowed(['coach', 'minor'], [link], admins)).toBe(true)
  })
  it("a second adult never gets the minor's email (only admins and their own coach)", () => {
    const minors = new Map([['minor', 'coach']])
    expect(dmEmail({ id: 'minor', email: 'kid@example.com' }, { id: 'second', role: 'COACH', isMinor: false }, false, minors)).toBe('')
    expect(dmEmail({ id: 'minor', email: 'kid@example.com' }, { id: 'coach', role: 'COACH', isMinor: false }, false, minors)).toBe('kid@example.com')
  })
  it('the minor check reads the coach link only, never group membership or the second adult', () => {
    const src = readFileSync(join(__dirname, '..', 'messaging', 'minor-dm-server.ts'), 'utf8')
    expect(src).toMatch(/coach: \{ select: \{ userId: true \} \}/)
    expect(src).not.toMatch(/ambassadorGroup|secondAdult|groupMemberships/)
  })
})
