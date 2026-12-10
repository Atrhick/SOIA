import { describe, expect, it } from 'vitest'
import {
  MAX_BRING, adultsNeededFor, allIssues, bookedByName, consentGroupKey, countGuests, dedupeKey, guestAccessFor, guestForViewer, honeypotFilled,
  isGuestTeam, minorGuestLine, placeFor, planPromotionEmails, promotionsFor, publicPlaces, signupSchema, slugifyEvent, waitlistOrder,
  type GuestSourceRow, type PromotionRow,
} from './guests'
import { consentExpiresAt, isLateRequest, releaseDayKey } from './guest-consent'
import {
  alreadySignedUpEmail, consentRequestEmail, heldLine, placeOpenedEmail, signedUpEmail, waitlistEmail,
} from './guest-emails'

const teams = [
  { leadId: 'ben', memberIds: ['sheila', 'tendai'] }, // the guest team (Registration)
]

describe('isGuestTeam', () => {
  it('uses the flag, else a Registration-like name', () => {
    expect(isGuestTeam({ name: 'Front desk', handlesGuests: true })).toBe(true)
    expect(isGuestTeam({ name: 'Registration & check-in' })).toBe(true)
    expect(isGuestTeam({ name: 'Venue' })).toBe(false)
  })
})

describe('guestAccessFor', () => {
  it('gives an under-18 NONE, even on the Registration team or when lead-like fields point at them', () => {
    expect(guestAccessFor({ role: 'MINOR', viewerId: 'tendai', guestTeams: teams, minorIds: ['tendai'] })).toBe('NONE')
    // Bad data: the minor shows up as lead of the guest team and with an adult role.
    expect(guestAccessFor({ role: 'TEAM_LEAD', viewerId: 'mia', guestTeams: [{ leadId: 'mia', memberIds: [] }], minorIds: ['mia'] })).toBe('NONE')
    expect(guestAccessFor({ role: 'EVENT_LEAD', viewerId: 'mia', guestTeams: [], minorIds: ['mia'] })).toBe('NONE')
  })
  it('gives FULL to admin, event lead, safeguarding lead and the guest-team lead', () => {
    expect(guestAccessFor({ role: 'ADMIN', viewerId: 'a', guestTeams: teams, minorIds: [] })).toBe('FULL')
    expect(guestAccessFor({ role: 'EVENT_LEAD', viewerId: 'e', guestTeams: teams, minorIds: [] })).toBe('FULL')
    expect(guestAccessFor({ role: 'SAFEGUARDING_LEAD', viewerId: 's', guestTeams: teams, minorIds: [] })).toBe('FULL')
    expect(guestAccessFor({ role: 'TEAM_LEAD', viewerId: 'ben', guestTeams: teams, minorIds: [] })).toBe('FULL')
  })
  it('gives DESK to an adult guest-team member and COUNTS to other adults', () => {
    expect(guestAccessFor({ role: 'MEMBER', viewerId: 'sheila', guestTeams: teams, minorIds: [] })).toBe('DESK')
    expect(guestAccessFor({ role: 'TEAM_LEAD', viewerId: 'lina', guestTeams: teams, minorIds: [] })).toBe('COUNTS')
    expect(guestAccessFor({ role: 'MEMBER', viewerId: 'x', guestTeams: teams, minorIds: [] })).toBe('COUNTS')
  })
})

const adultRow: GuestSourceRow = {
  id: 'g1', firstName: 'Ana', lastName: 'Lopez', isMinor: false, status: 'REGISTERED', consent: 'NOT_NEEDED', source: 'SIGNUP',
  email: 'ana@example.com', phone: '+1 702 555 0101', parentName: null, parentEmail: null, parentPhone: null, pickupName: null, photoConsent: null,
  needs: 'Wheelchair; call me on 702 555 0101', createdAt: new Date('2027-01-01T00:00:00Z'), checkedInAt: null, checkedOutAt: null,
}
const minorRow: GuestSourceRow = {
  ...adultRow, id: 'g2', firstName: 'Jordan', isMinor: true, email: null, phone: null, consent: 'CONFIRMED',
  parentName: 'Sam Reed', parentEmail: 'sam@example.com', parentPhone: '+1 702 555 0102', pickupName: 'Sam Reed', photoConsent: true, needs: null,
}
const extra = { signedUpOn: '2027-01-01', waitlistPosition: null, checkedInByName: null, cantEmailParent: false }

describe('guestForViewer', () => {
  it('keeps contact details at FULL', () => {
    const a = guestForViewer(adultRow, 'FULL', extra)
    expect(a.email).toBe('ana@example.com')
    expect(a.phone).toBe('+1 702 555 0101')
    expect(a.needs).toContain('702 555 0101')
    const m = guestForViewer(minorRow, 'FULL', extra)
    expect(m.parentEmail).toBe('sam@example.com')
    expect(m.parentPhone).toBe('+1 702 555 0102')
  })
  it('removes email, phone, parent email and parent phone below FULL and strips contact text from needs', () => {
    const a = guestForViewer(adultRow, 'DESK', extra)
    expect(a.email).toBeNull()
    expect(a.phone).toBeNull()
    expect(a.needs).not.toContain('702')
    const m = guestForViewer(minorRow, 'DESK', extra)
    expect(m.parentEmail).toBeNull()
    expect(m.parentPhone).toBeNull()
    // S3: DESK sees names and consent only, never the parent's name.
    expect(m.parentName).toBeNull()
    expect(m.consent).toBe('CONFIRMED')
    expect(m.pickupName).toBe('Sam Reed')
    expect(JSON.stringify({ ...m, pickupName: null })).not.toContain('Sam')
    expect(JSON.stringify(m)).not.toContain('@')
  })
  it('never gives an under-18 an own email or phone, even at FULL', () => {
    const m = guestForViewer({ ...minorRow, email: 'kid@example.com', phone: '555 0100 222' }, 'FULL', extra)
    expect(m.email).toBeNull()
    expect(m.phone).toBeNull()
  })
})

describe('placeFor and the waiting list', () => {
  it('is REGISTERED until full, then WAITLISTED; no limit never waitlists', () => {
    expect(placeFor({ capacity: 2, registered: 0 })).toBe('REGISTERED')
    expect(placeFor({ capacity: 2, registered: 1 })).toBe('REGISTERED')
    expect(placeFor({ capacity: 2, registered: 2 })).toBe('WAITLISTED')
    expect(placeFor({ capacity: null, registered: 500 })).toBe('REGISTERED')
  })
  it('counts under-18s waiting for consent as holding a place', () => {
    const rows = [
      { isMinor: true, status: 'REGISTERED' as const, consent: 'PENDING' as const, checkedInAt: null },
      { isMinor: false, status: 'REGISTERED' as const, consent: 'NOT_NEEDED' as const, checkedInAt: null },
    ]
    const c = countGuests(rows, { capacity: 2, adultsOnDuty: 3, priceNote: null, signupOpen: true })
    expect(c.registered).toBe(2)
    expect(placeFor({ capacity: 2, registered: c.registered })).toBe('WAITLISTED')
  })
  it('orders the waiting list earliest first and promotes as many as there are free places', () => {
    const w = [
      { id: 'c', waitlistedAt: new Date('2027-01-03'), createdAt: new Date('2027-01-03') },
      { id: 'a', waitlistedAt: new Date('2027-01-01'), createdAt: new Date('2027-01-01') },
      { id: 'b', waitlistedAt: new Date('2027-01-02'), createdAt: new Date('2027-01-02') },
    ]
    expect(waitlistOrder(w).map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(promotionsFor({ capacity: 10, registered: 8, waitlist: w })).toEqual(['a', 'b'])
    expect(promotionsFor({ capacity: 10, registered: 10, waitlist: w })).toEqual([])
    expect(promotionsFor({ capacity: null, registered: 10, waitlist: w })).toEqual(['a', 'b', 'c'])
  })
  it('says "12 places left" below 20 and "full" at 0', () => {
    expect(publicPlaces(150, 41)).toEqual({ placesLeft: null, full: false })
    expect(publicPlaces(150, 138)).toEqual({ placesLeft: 12, full: false })
    expect(publicPlaces(150, 150)).toEqual({ placesLeft: null, full: true })
    expect(publicPlaces(null, 999)).toEqual({ placesLeft: null, full: false })
  })
})

describe('counts', () => {
  it('counts consent, check-in and the 1-in-10 adult ratio, with no names', () => {
    const rows = [
      ...Array.from({ length: 24 }, () => ({ isMinor: true, status: 'REGISTERED' as const, consent: 'CONFIRMED' as const, checkedInAt: null })),
      ...Array.from({ length: 3 }, () => ({ isMinor: true, status: 'REGISTERED' as const, consent: 'PENDING' as const, checkedInAt: null })),
      ...Array.from({ length: 2 }, () => ({ isMinor: true, status: 'REGISTERED' as const, consent: 'MISSING' as const, checkedInAt: null })),
      ...Array.from({ length: 12 }, () => ({ isMinor: false, status: 'REGISTERED' as const, consent: 'NOT_NEEDED' as const, checkedInAt: new Date() })),
      ...Array.from({ length: 3 }, () => ({ isMinor: false, status: 'WAITLISTED' as const, consent: 'NOT_NEEDED' as const, checkedInAt: null })),
    ]
    const c = countGuests(rows, { capacity: 150, adultsOnDuty: 12, priceNote: 'Adults $25', signupOpen: true })
    expect(c).toMatchObject({ registered: 41, waitlisted: 3, adults: 12, minors: 29, consentConfirmed: 24, consentPending: 3, consentMissing: 2, checkedIn: 12, ratioOk: true })
    expect(Object.keys(c).some((k) => /name|email|phone/i.test(k))).toBe(false)
    // PENDING reads "waiting for parent ◆"; "missing ▲" is only for under-18s with no request yet.
    expect(minorGuestLine(c)).toContain('Under-18 guests: 29 registered · parent consent: 24 ✓ · 3 waiting for parent ◆ · 2 missing ▲')
    expect(adultsNeededFor(29)).toBe(3)
    expect(countGuests(rows, { capacity: 150, adultsOnDuty: 2, priceNote: null, signupOpen: true }).ratioOk).toBe(false)
  })
})

describe('dedupeKey', () => {
  it('is the lowercased email for adults and parent|first|last for under-18s', () => {
    expect(dedupeKey({ isMinor: false, email: ' Ana@Example.com ', firstName: 'Ana', lastName: 'L' })).toBe('ana@example.com')
    expect(dedupeKey({ isMinor: true, parentEmail: 'Sam@Example.com', firstName: 'Jordan', lastName: 'Reed' })).toBe('sam@example.com|jordan|reed')
    expect(dedupeKey({ isMinor: false, email: '', firstName: 'A', lastName: 'B' })).toBeNull()
    expect(dedupeKey({ isMinor: true, parentEmail: null, firstName: 'A', lastName: 'B' })).toBeNull()
  })
  it('makes a slug from the event name', () => {
    expect(slugifyEvent('Leadership Summit 2027!')).toBe('leadership-summit-2027')
  })
})

describe('signupSchema', () => {
  const minor = { age: 'MINOR', firstName: 'Jordan', lastName: 'Reed', parentName: 'Sam Reed', parentEmail: 'sam@example.com', parentPhone: '', parentKnows: true }
  it('accepts an under-18 with a parent', () => {
    expect(signupSchema.safeParse(minor).success).toBe(true)
  })
  it('refuses an under-18 without a parent email', () => {
    expect(signupSchema.safeParse({ ...minor, parentEmail: '' }).success).toBe(false)
  })
  it('refuses an under-18 own email or phone (strict)', () => {
    expect(signupSchema.safeParse({ ...minor, email: 'kid@example.com' }).success).toBe(false)
    expect(signupSchema.safeParse({ ...minor, phone: '+1 702 555 0100' }).success).toBe(false)
  })
  it('needs the "my parent knows" tick', () => {
    expect(signupSchema.safeParse({ ...minor, parentKnows: false }).success).toBe(false)
  })
  it('caps "bringing someone" at 5 and needs another parent’s email when not theirs', () => {
    const adult = { age: 'ADULT', firstName: 'Ana', lastName: 'Lopez', email: 'ana@example.com', phone: '', needs: '' }
    const kid = { firstName: 'K', lastName: 'L', mine: true }
    expect(signupSchema.safeParse({ ...adult, bring: Array(MAX_BRING).fill(kid) }).success).toBe(true)
    expect(signupSchema.safeParse({ ...adult, bring: Array(MAX_BRING + 1).fill(kid) }).success).toBe(false)
    const r = signupSchema.safeParse({ ...adult, bring: [{ firstName: 'K', lastName: 'L', mine: false, parentName: 'P', parentEmail: 'nope' }] })
    expect(r.success).toBe(false)
    if (!r.success) expect(r.error.issues[0].path.join('.')).toBe('bring.0.parentEmail')
  })
  it('treats a filled honeypot as spam', () => {
    expect(honeypotFilled('http://spam.example')).toBe(true)
    expect(honeypotFilled('')).toBe(false)
    expect(honeypotFilled(null)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// QA round 2026-12-10
// ---------------------------------------------------------------------------

const T = (d: string) => new Date(`2027-01-${d}T12:00:00Z`)

describe('sign-up groups on the waiting list (M3)', () => {
  // Ana signed up with her two children (one group), then Ben alone, then Cy alone.
  const ana = { id: 'ana', waitlistedAt: T('01'), createdAt: T('01'), bookedById: null }
  const kid1 = { id: 'k1', waitlistedAt: T('01'), createdAt: T('01'), bookedById: 'ana' }
  const kid2 = { id: 'k2', waitlistedAt: T('01'), createdAt: T('01'), bookedById: 'ana' }
  const ben = { id: 'ben', waitlistedAt: T('02'), createdAt: T('02'), bookedById: null }
  const cy = { id: 'cy', waitlistedAt: T('03'), createdAt: T('03'), bookedById: null }
  const list = [cy, kid2, ben, ana, kid1]

  it('moves a whole group up together when enough places open', () => {
    expect(promotionsFor({ capacity: 10, registered: 7, waitlist: list }).sort()).toEqual(['ana', 'k1', 'k2'])
    expect(promotionsFor({ capacity: 10, registered: 6, waitlist: list }).sort()).toEqual(['ana', 'ben', 'k1', 'k2'])
  })
  it('keeps the group at the head when too few places open, and never skips past it', () => {
    expect(promotionsFor({ capacity: 10, registered: 8, waitlist: list })).toEqual([]) // 2 free, the group needs 3: Ben waits too
    expect(promotionsFor({ capacity: 10, registered: 9, waitlist: list })).toEqual([])
  })
  it('moves everyone up with no limit', () => {
    expect(promotionsFor({ capacity: null, registered: 99, waitlist: list })).toHaveLength(5)
  })
  it('places a sign-up form together: all get places, or all wait; nobody jumps a waiting list', () => {
    expect(placeFor({ capacity: 10, registered: 7, size: 3 })).toBe('REGISTERED')
    expect(placeFor({ capacity: 10, registered: 8, size: 3 })).toBe('WAITLISTED')
    expect(placeFor({ capacity: 10, registered: 5, waiting: 1, size: 1 })).toBe('WAITLISTED')
    expect(placeFor({ capacity: null, registered: 5, waiting: 4, size: 3 })).toBe('REGISTERED')
  })
})

describe('emails when a waiting-list group moves up (M3, S6)', () => {
  const at = new Date('2027-03-01T15:00:00Z')
  const row = (o: Partial<PromotionRow> & { id: string }): PromotionRow => ({
    isMinor: true, firstName: o.id, email: null, parentEmail: null, consent: 'PENDING', consentRequestedAt: at, bookedById: null, ...o,
  })
  const adult = row({ id: 'Ana', isMinor: false, email: 'ana@example.com', consent: 'NOT_NEEDED', consentRequestedAt: null })
  const own1 = row({ id: 'Kai', bookedById: 'Ana', parentEmail: 'ana@example.com' })
  const own2 = row({ id: 'Lu', bookedById: 'Ana', parentEmail: 'ANA@example.com' })
  const other1 = row({ id: 'Max', bookedById: 'Ana', parentEmail: 'pat@example.com' })
  const other2 = row({ id: 'Nia', bookedById: 'Ana', parentEmail: 'pat@example.com' })
  const solo = row({ id: 'Oz', parentEmail: 'ray@example.com' })
  const bookers = new Map([['Ana', { firstName: 'Ana', lastName: 'Lopez', email: 'ana@example.com' }]])

  it('one link per consent group, held by the first child', () => {
    expect(consentGroupKey(own1)).toBe(consentGroupKey(own2))
    expect(consentGroupKey(other1)).not.toBe(consentGroupKey(own1))
    expect(consentGroupKey(solo)).toBe('Oz')
  })
  it('sends the adult ONE email with the confirm link for their own children, and each other parent one email naming every child', () => {
    const tokens = new Map<string, string | null>([['Kai', 'tok-own'], ['Lu', null], ['Max', 'tok-pat'], ['Nia', null], ['Oz', 'tok-ray'], ['Ana', null]])
    const plan = planPromotionEmails([adult, own1, own2, other1, other2, solo], tokens, bookers)
    expect(plan).toEqual([
      { kind: 'ADULT', guestId: 'Ana', children: { ids: ['Kai', 'Lu'], firstNames: ['Kai', 'Lu'], token: 'tok-own' } },
      { kind: 'PARENT', guestId: 'Max', ids: ['Max', 'Nia'], firstNames: ['Max', 'Nia'], token: 'tok-pat', bookedBy: 'Ana Lopez' },
      { kind: 'PARENT', guestId: 'Oz', ids: ['Oz'], firstNames: ['Oz'], token: 'tok-ray', bookedBy: null },
    ])
  })
  it('sends own children to their parent (the adult) even when the adult already had a place', () => {
    const plan = planPromotionEmails([own1, own2], new Map([['Kai', 'tok']]), bookers)
    expect(plan).toEqual([{ kind: 'PARENT', guestId: 'Kai', ids: ['Kai', 'Lu'], firstNames: ['Kai', 'Lu'], token: 'tok', bookedBy: null }])
  })
  it('names the adult only when they are not the parent', () => {
    expect(bookedByName(other1, bookers.get('Ana'))).toBe('Ana Lopez')
    expect(bookedByName(own2, bookers.get('Ana'))).toBeNull()
    expect(bookedByName(solo, null)).toBeNull()
  })
  it('the consent emails name every child, and the adult who signed them up', () => {
    const ev = { eventName: 'Summit', whenText: 'Sat 24 Apr 2027 · 8:30 am CT', location: null, priceNote: null, eventDay: '2027-04-24' }
    const own = placeOpenedEmail({ first: 'Ana', event: ev, placeUrl: 'https://x/p', minor: null, children: { childFirsts: ['Kai', 'Lu'], consentUrl: 'https://x/c', releaseDay: '2027-03-15' } })
    expect(own.html).toContain('for you and Kai and Lu')
    expect(own.html).toContain('Confirm for Kai and Lu')
    const pat = placeOpenedEmail({ first: 'Pat', event: ev, placeUrl: 'https://x/p', minor: { childFirst: 'Max and Nia', count: 2, consentUrl: 'https://x/c', releaseDay: '2027-03-15', bookedBy: 'Ana Lopez' } })
    expect(pat.html).toContain('Max and Nia')
    expect(pat.html).toContain('Ana Lopez signed Max and Nia up')
    expect(pat.html).toContain("If you don't know this person")
  })
})

describe('guest emails (S6, S8, footer)', () => {
  const ev = { eventName: 'Summit', whenText: 'Sat 24 Apr 2027 · 8:30 am CT', location: 'Hall', priceNote: null, eventDay: '2027-04-24' }
  it('a parent asked about a child another adult signed up sees that adult and the way out', () => {
    const m = consentRequestEmail({ parentFirst: 'Pat', childFirst: 'Max', event: ev, consentUrl: 'https://x/c', releaseDay: '2027-03-15', bookedBy: 'Ana Lopez' })
    expect(m.html).toContain('Ana Lopez signed Max up')
    expect(m.html).toContain(`If you don't know this person, choose "No, remove Max's details"`)
    const own = consentRequestEmail({ parentFirst: 'Pat', childFirst: 'Max', event: ev, consentUrl: 'https://x/c', releaseDay: '2027-03-15' })
    expect(own.html).not.toContain('know this person')
  })
  it('says "you signed up for <event>" in the footer, not the Get Involved line', () => {
    const m = signedUpEmail({ first: 'Ana', event: ev, placeUrl: 'https://x/p' })
    expect(m.html).toContain('because you signed up for Summit')
    expect(m.html).not.toContain('asked about a NowTransformed program')
    expect(consentRequestEmail({ parentFirst: 'Pat', childFirst: 'Max', event: ev, consentUrl: 'u', releaseDay: '2027-03-15' }).html).toContain('because Max was signed up for Summit')
  })
  it('a duplicate under-18 sign-up gets the parent an "already signed up" email', () => {
    const m = alreadySignedUpEmail({ first: 'Pat', childFirst: 'Max', event: ev, placeUrl: 'https://x/p' })
    expect(m.subject).toBe('Max is already signed up for Summit')
    expect(m.html).toContain('Hi Pat')
  })
  it('the waiting-list email promises a confirm email for the children, not "check your email"', () => {
    const m = waitlistEmail({ first: 'Ana', event: ev, position: 2, placeUrl: 'u', childFirsts: ['Kai'] })
    // QA B7: sized by the whole group, never "when a place opens" for a family.
    expect(m.html).toContain("If enough places open for all of you (2), we'll email you straight away, and the places are yours. We'll ask you then to confirm for Kai.")
    expect(m.html).not.toContain('when a place opens')
  })
})

describe('late requests: the release day never falls after the event', () => {
  const ZONE = 'America/Chicago'
  it('a sign-up less than a day before the event releases on the event day', () => {
    const req = new Date('2027-04-23T20:00:00Z') // the evening before, CT
    expect(isLateRequest({ requestedAt: req, eventDay: '2027-04-24', zone: ZONE })).toBe(true)
    expect(releaseDayKey({ requestedAt: req, eventDay: '2027-04-24', zone: ZONE })).toBe('2027-04-24')
    const walkUp = new Date('2027-04-24T16:00:00Z') // at the door
    expect(releaseDayKey({ requestedAt: walkUp, eventDay: '2027-04-24', zone: ZONE })).toBe('2027-04-24')
    expect(consentExpiresAt({ requestedAt: walkUp, eventDay: '2027-04-24', zone: ZONE }).getTime()).toBeGreaterThan(walkUp.getTime())
  })
  it('the copy says the OK is needed before the event starts', () => {
    expect(heldLine('Max', null, '2027-04-24', '2027-04-24')).toContain('before the event starts')
    expect(heldLine('Max', null, '2027-04-20', '2027-04-24')).toContain('If it isn\'t confirmed by')
  })
})

describe('form errors', () => {
  it('returns every field error at once', () => {
    const r = signupSchema.safeParse({ age: 'MINOR', firstName: '', lastName: '', parentName: '', parentEmail: 'x', parentPhone: '', parentKnows: false })
    expect(r.success).toBe(false)
    if (!r.success) {
      const all = allIssues(r.error)
      expect(Object.keys(all.errors)).toEqual(expect.arrayContaining(['firstName', 'lastName', 'parentName', 'parentEmail', 'parentKnows']))
    }
  })
})
