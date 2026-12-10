import { describe, expect, it } from 'vitest'
import {
  cancelledWords, countWords, freePlacesWords, guestsTopLine, listWords, placesOf, possessiveList, signupGroupsOf, splitNames,
  waitGroupWords, waitlistHead, waitlistNumbers,
} from './guests'
import { ADD_LINK_DAYS, addRequestExpired, checkAddRequest, openAddRequest, sealAddRequest, type AddRequest } from './guest-consent'
import { addChildrenRequestEmail, placeCancelledEmail } from './guest-emails'

// QA round 4 (2026-12-10) on the Guests area of event plans.
const event = { eventName: 'Summit', whenText: 'Sat 24 Apr 2027 · 8:30 am CT', location: null, priceNote: null, eventDay: '2027-04-24' }
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')

describe('A9: the one list and plural helper', () => {
  it('lists names with commas and one "and"', () => {
    expect(listWords([])).toBe('')
    expect(listWords(['Tia'])).toBe('Tia')
    expect(listWords(['Tia', 'Uli'])).toBe('Tia and Uli')
    expect(listWords(['Tia', 'Uli', 'Vin'])).toBe('Tia, Uli and Vin')
    expect(splitNames('Tia, Uli and Vin')).toEqual(['Tia', 'Uli', 'Vin'])
  })
  it('gives each name its own possessive and place', () => {
    expect(possessiveList(['Uli', 'Vin'])).toBe("Uli's and Vin's")
    expect(placesOf(['Max'])).toBe("Max's place")
    expect(placesOf(['Uli', 'Vin'])).toBe("Uli's and Vin's places")
    expect(placesOf(['Tia', 'Uli', 'Vin'])).toBe("Tia's, Uli's and Vin's places")
  })
  it('counts with the right plural', () => {
    expect(countWords(1, 'place', 'places')).toBe('1 place')
    expect(countWords(2, 'place', 'places')).toBe('2 places')
    expect(freePlacesWords({ capacity: 10, registered: 9 })).toBe('1 place is free')
    expect(freePlacesWords({ capacity: 10, registered: 8 })).toBe('2 places are free')
  })
  it('the cancel email reads "your place and Uli\'s and Vin\'s places"', () => {
    const m = placeCancelledEmail({ first: 'Tia', childFirst: null, event, alsoChildren: ['Uli', 'Vin'] })
    expect(text(m.html)).toContain("your place and Uli's and Vin's places at Summit")
    expect(text(m.html)).not.toContain("Uli and Vin's")
  })
})

describe('A4: waiting-list numbers count groups', () => {
  const t = (m: number) => new Date(Date.UTC(2027, 0, 1, 0, m))
  const rows = [
    { id: 'tia', waitlistedAt: t(1), createdAt: t(1), bookedById: null },
    { id: 'uli', waitlistedAt: t(1), createdAt: t(1), bookedById: 'tia' },
    { id: 'vin', waitlistedAt: t(1), createdAt: t(1), bookedById: 'tia' },
    { id: 'sol', waitlistedAt: t(2), createdAt: t(2), bookedById: null },
  ]
  it('every member of a group shows the same number; the next solo person is #2', () => {
    const n = waitlistNumbers(rows)
    expect([n.get('tia'), n.get('uli'), n.get('vin')]).toEqual([1, 1, 1])
    expect(n.get('sol')).toBe(2)
  })
  it('a group starting at #2 makes the next solo person #3', () => {
    const n = waitlistNumbers([{ id: 'ann', waitlistedAt: t(0), createdAt: t(0), bookedById: null }, ...rows])
    expect([n.get('tia'), n.get('uli'), n.get('vin'), n.get('sol')]).toEqual([2, 2, 2, 3])
  })
  it('names the adult first, then the children', () => {
    const people = [
      { id: 'uli', bookedById: 'tia', status: 'WAITLISTED' as const, firstName: 'Uli', isMinor: true },
      { id: 'tia', bookedById: null, status: 'WAITLISTED' as const, firstName: 'Tia', isMinor: false },
      { id: 'vin', bookedById: 'tia', status: 'WAITLISTED' as const, firstName: 'Vin', isMinor: true },
    ]
    const groups = signupGroupsOf(people)
    const byId = new Map(people.map((p) => [p.id, p]))
    expect(waitGroupWords(people[1], groups, byId)).toBe('with Uli and Vin')
    expect(waitGroupWords(people[0], groups, byId)).toBe('with Tia and Vin')
  })
})

describe('A10: the Guests top card', () => {
  const c = { registered: 8, capacity: 10, waitlisted: 3, minors: 0, checkedIn: 0 }
  it('does not say "no under-18s" while under-18s are waiting', () => {
    const line = guestsTopLine(c, { minorsWaiting: 2, free: 2, nextGroupSize: 3, showCheckedIn: false })
    expect(line).not.toContain('no under')
    expect(line).toContain('2 under-18s on the waiting list')
    expect(guestsTopLine({ ...c, waitlisted: 0 }, { minorsWaiting: 0, free: 2, nextGroupSize: null, showCheckedIn: false })).toContain('no under-18s')
  })
  it('says why free places are not used', () => {
    expect(guestsTopLine(c, { minorsWaiting: 2, free: 2, nextGroupSize: 3, showCheckedIn: false })).toContain('2 places free · the next group needs 3')
    expect(guestsTopLine(c, { minorsWaiting: 0, free: 1, nextGroupSize: 3, showCheckedIn: false })).toContain('1 place free · the next group needs 3')
    expect(guestsTopLine(c, { minorsWaiting: 0, free: 0, nextGroupSize: 3, showCheckedIn: false })).not.toContain('free')
  })
  it('works out the head of the queue', () => {
    const t = new Date('2027-01-01T00:00:00Z')
    const w = [{ id: 'a', waitlistedAt: t, createdAt: t, bookedById: null }, { id: 'b', waitlistedAt: t, createdAt: t, bookedById: 'a' }]
    expect(waitlistHead({ capacity: 10, registered: 9, waitlist: w })).toEqual({ free: 1, nextGroupSize: 2 })
  })
})

describe('A11: self-cancel words', () => {
  it('names who was cancelled', () => {
    expect(cancelledWords(false, 'Pam', ['Kit', 'Max'])).toBe("Your place and Kit's and Max's places are cancelled.")
    expect(cancelledWords(false, 'Pam', ['Kit'])).toBe("Your place and Kit's place are cancelled.")
    expect(cancelledWords(false, 'Pam', [])).toBe('Your place is cancelled.')
    expect(cancelledWords(true, 'Kit', [])).toBe("Kit's place is cancelled.")
  })
  it('sends a confirmation that says it was at their request', () => {
    const m = placeCancelledEmail({ first: 'Pam', childFirst: null, event, alsoChildren: ['Kit', 'Max'], byYou: true, signupUrl: 'https://x/event/summit' })
    expect(m.subject).toBe('Your places at Summit are cancelled')
    expect(text(m.html)).toContain("as you asked, your place and Kit's and Max's places at Summit")
    expect(text(m.html)).toContain("If you didn't cancel this, reply to this email")
  })
})

describe('A15 / D1: plain hyphens in the text (screens keep them unbroken with <NoBreak>)', () => {
  it('the top line holds a plain "under-18s" so search and copy match', () => {
    const line = guestsTopLine({ registered: 1, capacity: null, waitlisted: 0, minors: 0, checkedIn: 0 }, { minorsWaiting: 0, free: null, nextGroupSize: null, showCheckedIn: false })
    expect(line).toContain('no under-18s')
    expect(line).toMatch(/^[\x20-\x7e·]*$/)
  })
})

describe('A1: sealed add-request links', () => {
  const req: AddRequest = {
    v: 1, planId: 'P1', adultId: 'vera', email: 'vera@example.com', iat: Date.UTC(2027, 1, 1), by: { firstName: 'Mal', lastName: 'Lory' },
    kids: [{ firstName: 'Zed', lastName: 'Kay', mine: false, parentName: 'Mal Lory', parentEmail: 'mal@evil.example' }],
  }
  const adult = { id: 'vera', planId: 'P1', isMinor: false, status: 'WAITLISTED', email: 'Vera@Example.com' }
  it('round-trips, and the token does not show the typed details', () => {
    const token = sealAddRequest(req)
    expect(token).not.toContain('mal')
    expect(openAddRequest(token)).toEqual(req)
  })
  it('refuses a changed token', () => {
    const token = sealAddRequest(req)
    expect(openAddRequest(token.slice(0, 20) + (token[20] === 'A' ? 'B' : 'A') + token.slice(21))).toBeNull()
    expect(openAddRequest('a'.repeat(64))).toBeNull()
  })
  it('works for its adult only, while not expired', () => {
    const now = new Date(req.iat + 1000)
    expect(checkAddRequest(req, adult, now).state).toBe('OK')
    expect(checkAddRequest(req, null, now).state).toBe('GONE')
    expect(checkAddRequest(req, { ...adult, id: 'other' }, now).state).toBe('GONE')
    expect(checkAddRequest(req, { ...adult, status: 'CANCELLED' }, now).state).toBe('GONE')
    expect(checkAddRequest(req, { ...adult, email: 'changed@example.com' }, now).state).toBe('GONE')
    expect(addRequestExpired(req, new Date(req.iat + ADD_LINK_DAYS * 86_400_000 - 1))).toBe(false)
    expect(checkAddRequest(req, adult, new Date(req.iat + ADD_LINK_DAYS * 86_400_000)).state).toBe('EXPIRED')
  })
  it('the request email says what will happen and holds the link', () => {
    const m = addChildrenRequestEmail({ first: 'Vera', childFirsts: ['Zed'], event, addUrl: 'https://x/add', outcome: 'WAIT_WITH_YOU', position: 1, own: [], others: ['Zed'], linkDays: 7 })
    expect(m.subject).toBe('Add Zed to your sign-up for Summit?')
    expect(text(m.html)).toContain('someone asked to add Zed to your sign-up for Summit')
    expect(text(m.html)).toContain('If this was you, choose Add Zed . Otherwise ignore this email')
    expect(text(m.html)).toContain('waits with you')
    expect(m.html).toContain('https://x/add')
  })
})
