import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { SECOND_ADULT_CANT_HELP, SECOND_ADULT_FIRST, SECOND_ADULT_NOT_ALLOWED, groupAdultsLine, secondAdultGap, secondAdultProblem, secondAdultRequired, under18NeedsSecond } from './second-adult'
import { secondAdultEmail } from './second-adult-emails'
import { chatUserIds, type AmbLite } from './members'
import { calendarUserIds, failedLine, notClearNotice } from './sync-server'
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
  const base = { userId: 'u2', active: true, isAdmin: false, readyCoach: true, notClear: false }
  it('a Ready coach or an admin', () => {
    expect(secondAdultProblem(base, 'coach')).toBeNull()
    expect(secondAdultProblem({ ...base, readyCoach: false, isAdmin: true }, 'coach')).toBeNull()
  })
  it('never the group’s own coach, even if Ready or an admin', () => {
    expect(secondAdultProblem({ ...base, userId: 'coach', isAdmin: true }, 'coach')).toBe(SECOND_ADULT_NOT_ALLOWED)
  })
  it('NOT_CLEAR always refuses, even for an admin (QA on ea5ed90)', () => {
    expect(secondAdultProblem({ ...base, readyCoach: false, isAdmin: true, notClear: true }, 'coach')).toBe(SECOND_ADULT_NOT_ALLOWED)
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

describe('an under-18 never joins a group with one adult', () => {
  it('adding an under-18, or bringing back a group with one, needs a second adult first', () => {
    expect(under18NeedsSecond({ anyUnder18: true, second: 'NONE' })).toBe(SECOND_ADULT_FIRST)
    expect(under18NeedsSecond({ anyUnder18: true, second: 'OK' })).toBeNull()
    expect(under18NeedsSecond({ anyUnder18: false, second: 'NONE' })).toBeNull()
  })
  it('a second adult who can\'t help (login off, NOT_CLEAR) also refuses, without saying why', () => {
    const m = under18NeedsSecond({ anyUnder18: true, second: 'CANT_HELP' })
    expect(m).toBe(SECOND_ADULT_CANT_HELP)
    expect(m).not.toMatch(/login|background|check/i)
  })
})

describe('does the second adult still cover the group (admin count)', () => {
  it('none, login off, or NOT_CLEAR count as missing, with the reason', () => {
    expect(secondAdultGap(null)).toBe('No second adult')
    expect(secondAdultGap({ name: 'Sam Second', active: false, notClear: false })).toBe("Sam Second's login is off")
    expect(secondAdultGap({ name: 'Sam Second', active: true, notClear: true })).toBe("Sam Second's background check is not clear")
    expect(secondAdultGap({ name: 'Sam Second', active: true, notClear: false })).toBeNull()
  })
})

describe('the email to the second adult', () => {
  const facts = { firstName: 'Sam', askedBy: 'Casey Coach', coachName: 'Casey Coach', groupName: 'Tuesday <group>', when: 'Tuesdays at 6:00 PM (America/Chicago)', firstMeeting: 'Tue, Jan 5, 6:00 PM', meetingLink: 'https://zoom.us/j/1', chatUrl: 'http://localhost/coach/collaboration/channels?channel=c1' }
  it('says who asked, when it meets, the link, and who to tell', () => {
    const m = secondAdultEmail(facts)
    expect(m.subject).toBe('Casey Coach asked you to be the second adult for Tuesday <group>')
    expect(m.html).toContain('Tuesdays at 6:00 PM (America/Chicago)')
    expect(m.html).toContain('Tue, Jan 5, 6:00 PM')
    expect(m.html).toContain('https://zoom.us/j/1')
    expect(m.html).toContain("Can't do it? Tell Casey Coach or our team.")
    expect(m.html).toContain('Tuesday &lt;group&gt;')
    expect(m.html).not.toContain('you asked about a NowTransformed program')
  })
  it('chosen by our team, no link, nothing left: still clear', () => {
    const m = secondAdultEmail({ ...facts, askedBy: null, meetingLink: null, firstMeeting: null })
    expect(m.subject).toBe("You're the second adult for Tuesday <group>")
    expect(m.html).toContain('our team chose you')
    expect(m.html).not.toContain('Meeting link')
  })
  it('never carries a non-web link', () => {
    expect(secondAdultEmail({ ...facts, meetingLink: 'javascript:alert(1)' }).html).not.toContain('javascript:')
  })
})

describe('when a NOT_CLEAR removal fails somewhere', () => {
  it('the admin notice names what was done and what must be done by hand', () => {
    const n = notClearNotice('Sam Second', ['Tuesday group'], ['Friday group'])
    expect(n).toContain('Tuesday group')
    expect(n).toContain("We couldn't take them out of Friday group. Remove them by hand now.")
    expect(failedLine(['A', 'B'])).toBe("We couldn't take them out of A, B. Remove them by hand now.")
  })
})
