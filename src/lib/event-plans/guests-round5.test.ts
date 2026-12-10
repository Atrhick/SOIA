import { describe, expect, it } from 'vitest'
import {
  MINORS_NOT_WELCOME, SIGNUP_DONE_BODY, SIGNUP_DONE_HEADING, countGuests, guestForViewer, minorGuestLine, nbClock, placesOpenWords, plural,
  publicPlaces, signupGroupKey, signupGroupsOf, waitGroupSize, waitGroupWords, waitlistNumbers, type GuestSourceRow,
} from './guests'
import { addChildrenRequestEmail, childrenAddedEmail, waitlistEmail } from './guest-emails'

// QA round 5 (2026-12-10) on the Guests area of event plans.
const event = { eventName: 'Summit', whenText: 'Sat 24 Apr 2027 · 6 pm CT', location: null, priceNote: null, eventDay: '2027-04-24' }
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')

describe('B1: the one neutral sign-up screen', () => {
  it('says the agreed words and names no outcome', () => {
    expect(SIGNUP_DONE_HEADING).toBe("Thanks, we've got your sign-up")
    expect(SIGNUP_DONE_BODY).toBe(
      'Check your email: it says whether you have a place or are on the waiting list, and what to do next. If anyone under 18 is coming, their parent or guardian will get an email to confirm.'
    )
    expect(`${SIGNUP_DONE_HEADING} ${SIGNUP_DONE_BODY}`).not.toMatch(/Nearly there|we've let|You're signed up|You're on the waiting list/)
  })
})

describe('B2: a DESK viewer never gets contact text in the pickup name', () => {
  const row: GuestSourceRow = {
    id: 'kit', firstName: 'Kit', lastName: 'Ray', isMinor: true, status: 'REGISTERED', consent: 'CONFIRMED', source: 'SIGNUP', email: null, phone: null,
    parentName: 'Pam Ray', parentEmail: 'pam@example.com', parentPhone: null, pickupName: 'Pam Qaphone 312-555-0144 pam.pick@example.com', photoConsent: true,
    needs: null, createdAt: '2027-01-01T00:00:00Z', checkedInAt: null, checkedOutAt: null,
  }
  const extra = { signedUpOn: '2027-01-01', waitlistPosition: null, checkedInByName: null, cantEmailParent: false }
  it('strips phone and email for DESK, keeps the name', () => {
    const d = guestForViewer(row, 'DESK', extra)
    expect(d.pickupName).toContain('Pam Qaphone')
    expect(d.pickupName).not.toContain('312')
    expect(d.pickupName).not.toContain('pam.pick')
    expect(JSON.stringify(d)).not.toContain('555-0144')
  })
  it('keeps the whole line for FULL', () => {
    expect(guestForViewer(row, 'FULL', extra).pickupName).toBe(row.pickupName)
  })
  it('gives nothing to COUNTS', () => {
    expect(guestForViewer(row, 'COUNTS', extra).pickupName).toBeNull()
  })
})

describe('B5: the public page never says "places left" while people wait', () => {
  it('is full with anyone waiting, even with a place free', () => {
    expect(publicPlaces(10, 9, 0)).toEqual({ placesLeft: 1, full: false })
    expect(publicPlaces(10, 9, 3)).toEqual({ placesLeft: null, full: true })
    expect(publicPlaces(null, 9, 3)).toEqual({ placesLeft: null, full: false })
  })
})

// Ned signed up with Ana (his own) and Pia (her parent is Lu): one sign-up form, one group of 3.
const t = new Date('2027-01-01T00:00:00Z')
const nedForm = [
  { id: 'ned', waitlistedAt: t, createdAt: t, bookedById: null, status: 'WAITLISTED' as const, firstName: 'Ned', isMinor: false },
  { id: 'ana', waitlistedAt: t, createdAt: t, bookedById: 'ned', status: 'WAITLISTED' as const, firstName: 'Ana', isMinor: true },
  { id: 'pia', waitlistedAt: t, createdAt: t, bookedById: 'ned', status: 'WAITLISTED' as const, firstName: 'Pia', isMinor: true },
]

describe('B6: a group is everyone on the sign-up form', () => {
  it('puts a child with another parent in the adult\'s group', () => {
    expect(new Set(nedForm.map((g) => signupGroupKey(g)))).toEqual(new Set(['ned']))
    expect(waitGroupSize(nedForm, 'pia')).toBe(3)
    expect(waitGroupSize(nedForm, 'ned')).toBe(3)
    expect(waitGroupSize(nedForm, 'nobody')).toBe(0)
    const n = waitlistNumbers(nedForm)
    expect([n.get('ned'), n.get('ana'), n.get('pia')]).toEqual([1, 1, 1])
  })
  it('the Guests tab says "with Ana and Pia" for Ned and "with Ned and Ana" for Pia', () => {
    const groups = signupGroupsOf(nedForm)
    const byId = new Map(nedForm.map((g) => [g.id, g]))
    expect(waitGroupWords(nedForm[0], groups, byId)).toBe('with Ana and Pia')
    expect(waitGroupWords(nedForm[2], groups, byId)).toBe('with Ned and Ana')
  })
  it("the adult's waiting-list email names Pia too, but asks him to confirm only for Ana", () => {
    const m = text(waitlistEmail({ first: 'Ned', event, position: 1, placeUrl: 'u', childFirsts: ['Ana', 'Pia'], confirmFor: ['Ana'], groupSize: 3 }).html)
    expect(m).toContain("You're number 1 on the waiting list, with Ana and Pia.")
    expect(m).toContain('If enough places open for all of you (3)')
    expect(m).toContain("We'll ask you then to confirm for Ana.")
    expect(m).not.toContain('confirm for Ana and Pia')
  })
  it("Pia's parent hears the whole group's size, not just Pia's", () => {
    const m = text(waitlistEmail({ first: 'Lu', event, position: 1, placeUrl: 'u', childFirst: 'Pia', bookedBy: 'Ned Oh', groupSize: 3 }).html)
    expect(m).toContain("when enough places open for everyone on Pia's sign-up (3)")
    expect(m).not.toContain('Ana')
  })
})

describe('B7: a waiting adult adds a child: the whole group\'s size', () => {
  it('the Add email says "when enough places open for all of you (3)"', () => {
    const m = text(addChildrenRequestEmail({ first: 'Uma', childFirsts: ['Vin'], event, addUrl: 'u', outcome: 'WAIT_WITH_YOU', position: 2, own: ['Vin'], others: [], linkDays: 7, groupSize: 3 }).html)
    expect(m).toContain('when enough places open for all of you (3)')
    // QA C7: said once, not again in the consent sentence right after it.
    expect(m.split('enough places open for all of you (3)')).toHaveLength(2)
    expect(m).toContain("We'll email you when enough places open for all of you (3). Because they're under 18, we'll then ask you, as their parent or guardian, to confirm.")
    expect(m).not.toContain('If enough places open for Vin')
    expect(m).not.toContain('when a place opens')
    expect(m).not.toContain('once a place opens')
  })
  it('the "added" email says the same', () => {
    const m = text(childrenAddedEmail({ first: 'Uma', own: ['Vin'], others: [], event, placeUrl: 'u', consentUrl: null, releaseDay: '2027-04-20', waitlisted: true, position: 2, groupSize: 3, adultWaiting: true }).html)
    expect(m).toContain('If enough places open for all of you (3)')
    expect(m).not.toContain('for Vin, we')
  })
  it('words: one person, the reader in the group, or not', () => {
    expect(placesOpenWords(1, 'IN_GROUP')).toBe('a place opens')
    expect(placesOpenWords(3, 'IN_GROUP')).toBe('enough places open for all of you (3)')
    expect(placesOpenWords(2, 'NOT_IN_GROUP')).toBe('enough places open for all of them (2)')
  })
})

describe('B8: "Add Bo" for one child is singular', () => {
  it('says "if the place is still free"', () => {
    const one = text(addChildrenRequestEmail({ first: 'Pam', childFirsts: ['Bo'], event, addUrl: 'u', outcome: 'PLACE', position: null, own: ['Bo'], others: [], linkDays: 7 }).html)
    expect(one).toContain('if the place is still free when you click')
    const two = text(addChildrenRequestEmail({ first: 'Pam', childFirsts: ['Bo', 'Cy'], event, addUrl: 'u', outcome: 'PLACE', position: null, own: ['Bo', 'Cy'], others: [], linkDays: 7 }).html)
    expect(two).toContain('if the places are still free when you click')
    expect(plural(1, 'place', 'places')).toBe('place')
  })
})

describe('B9 / B16: lines that never break in the wrong place', () => {
  it('keeps "6 pm CT" together', () => {
    expect(nbClock('Sat 24 Apr 2027 · 6 pm CT')).toBe('Sat 24 Apr 2027 · 6 pm CT')
    expect(nbClock('8:30 am GMT+1')).toBe('8:30 am GMT+1')
    expect(nbClock('6 pm')).toBe('6 pm')
  })
  it('keeps a plain hyphen in under-18 UI copy (D1: screens wrap it with <NoBreak>, the text stays searchable)', () => {
    expect(MINORS_NOT_WELCOME).toContain('under-18s')
    const c = countGuests([{ isMinor: true, status: 'REGISTERED', consent: 'CONFIRMED', checkedInAt: null }], { capacity: 10, adultsOnDuty: 2, priceNote: null, signupOpen: true })
    expect(minorGuestLine(c)).toContain('Under-18 guests: 1 registered')
    expect(minorGuestLine(c)).toContain('every 10 under-18s')
  })
})

describe('QA D2: the Add email words each child in a mixed group', () => {
  it('names the own child and the other parent\'s child separately', () => {
    const m = text(addChildrenRequestEmail({ first: 'Quinn', childFirsts: ['Rae', 'Sid'], event, addUrl: 'u', outcome: 'WAITLIST', position: 3, own: ['Rae'], others: ['Sid'], linkDays: 7 }).html)
    expect(m).toContain("Because Rae is under 18, we'll then ask you, as Rae's parent or guardian, to confirm.")
    expect(m).toContain("For Sid, we'll let the parent named on the form know.")
    expect(m).not.toContain('as their parent')
  })
  it('two own children and one other', () => {
    const m = text(addChildrenRequestEmail({ first: 'Quinn', childFirsts: ['Rae', 'Ash', 'Sid'], event, addUrl: 'u', outcome: 'PLACE', position: null, own: ['Rae', 'Ash'], others: ['Sid'], linkDays: 7 }).html)
    expect(m).toContain("Because Rae and Ash are under 18, we'll then ask you, as their parent or guardian, to confirm.")
    expect(m).toContain("For Sid, we'll then email the parent named on the form to confirm.")
  })
})
