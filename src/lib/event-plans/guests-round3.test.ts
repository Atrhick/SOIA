import { describe, expect, it } from 'vitest'
import {
  addGuestPlacement, addedChildrenPlacement, canOverrideCapacity, lapsedNoticeKey, possessive, removeLapsedItem, signupGroupsOf, waitGroupWords,
  waitReason,
} from './guests'
import { consentTokenFor, hashToken, ownChildConsentLinks, type PlaceChildRow } from './guest-consent'
import {
  adultWithChildrenEmail, alreadySignedUpEmail, childrenAddedEmail, consentConfirmedEmail, consentExpiredEmail, consentReminderEmail,
  consentRequestEmail, placeCancelledEmail, placeOpenedEmail, waitlistEmail,
} from './guest-emails'

// QA round 3 (2026-12-10) on the Guests area of event plans.
const event = { eventName: 'Summit', whenText: 'Sat 24 Apr 2027 · 8:30 am CT', location: null, priceNote: null, eventDay: '2027-04-24' }
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')

describe('N1: only FULL may add past the waiting list', () => {
  it('refuses overCapacity for DESK (and COUNTS), allows it for FULL', () => {
    expect(canOverrideCapacity('FULL')).toBe(true)
    expect(canOverrideCapacity('DESK')).toBe(false)
    expect(addGuestPlacement({ access: 'DESK', overCapacity: true, capacity: 10, registered: 10, waiting: 0 })).toHaveProperty('error')
    expect(addGuestPlacement({ access: 'DESK', overCapacity: false, capacity: 10, registered: 10, waiting: 0 })).toEqual({ status: 'WAITLISTED' })
    expect(addGuestPlacement({ access: 'FULL', overCapacity: true, capacity: 10, registered: 10, waiting: 0 })).toEqual({ status: 'REGISTERED' })
    expect(addGuestPlacement({ access: 'FULL', overCapacity: false, capacity: 10, registered: 3, waiting: 0 })).toEqual({ status: 'REGISTERED' })
  })
})

describe('N3: children added by an adult already on the list', () => {
  it('wait with a waiting adult; otherwise follow the group rules', () => {
    expect(addedChildrenPlacement({ adultStatus: 'WAITLISTED', capacity: 10, registered: 2, waiting: 1, size: 1 })).toBe('WAITLISTED')
    expect(addedChildrenPlacement({ adultStatus: 'REGISTERED', capacity: 10, registered: 8, waiting: 0, size: 2 })).toBe('REGISTERED')
    expect(addedChildrenPlacement({ adultStatus: 'REGISTERED', capacity: 10, registered: 9, waiting: 0, size: 2 })).toBe('WAITLISTED')
    expect(addedChildrenPlacement({ adultStatus: 'REGISTERED', capacity: 10, registered: 2, waiting: 1, size: 1 })).toBe('WAITLISTED')
  })

  it('the adult gets one email naming the child, with the confirm link', () => {
    const m = childrenAddedEmail({ first: 'Pam', own: ['Max'], others: [], event, placeUrl: 'https://x/p', consentUrl: 'https://x/c', releaseDay: '2027-01-14', waitlisted: false, position: 1 })
    expect(m.subject).toBe("Please confirm Max's place at Summit")
    expect(text(m.html)).toContain("we've added Max to your sign-up")
    expect(text(m.html)).toContain("before Max's place is confirmed")
    expect(m.html).toContain('https://x/c')
  })
})

describe('F2: sign-up groups on the Guests tab', () => {
  const rows = [
    { id: 'riley', bookedById: null, status: 'WAITLISTED' as const, firstName: 'Riley' },
    { id: 'kit', bookedById: 'riley', status: 'WAITLISTED' as const, firstName: 'Kit' },
    { id: 'lou', bookedById: 'riley', status: 'WAITLISTED' as const, firstName: 'Lou' },
    { id: 'solo', bookedById: null, status: 'WAITLISTED' as const, firstName: 'Solo' },
    { id: 'gone', bookedById: 'riley', status: 'CANCELLED' as const, firstName: 'Gone' },
  ]
  const groups = signupGroupsOf(rows)
  const byId = new Map(rows.map((r) => [r.id, r]))
  it('groups an adult with the children they brought, cancelled left out', () => {
    expect(groups.riley).toEqual(['kit', 'lou'])
    expect(groups.kit).toEqual(['riley', 'lou'])
    expect(groups.solo).toEqual([])
    expect(groups.gone).toBeUndefined()
  })
  it('says who waits together', () => {
    expect(waitGroupWords(rows[1], groups, byId)).toBe('with Riley and Lou')
    expect(waitGroupWords(rows[0], groups, byId)).toBe('with Kit and Lou')
    expect(waitGroupWords(rows[3], groups, byId)).toBeNull()
  })
})

describe('F5: why a new guest would wait', () => {
  it('full vs behind the waiting list', () => {
    expect(waitReason({ capacity: 10, registered: 10, waitlisted: 0 })).toBe('FULL')
    expect(waitReason({ capacity: 10, registered: 9, waitlisted: 3 })).toBe('BEHIND')
    expect(waitReason({ capacity: 10, registered: 9, waitlisted: 0 })).toBeNull()
    expect(waitReason({ capacity: null, registered: 90, waitlisted: 0 })).toBeNull()
  })
})

describe('N7: the "parent consent not given" notice', () => {
  it('is keyed per guest per plan-zone day', () => {
    const a = lapsedNoticeKey('g1', 'America/Chicago', new Date('2027-04-24T15:00:00Z'))
    expect(a.key).toBe('guest-lapsed-g1-2027-04-24')
    expect(a.dayStart.toISOString()).toBe('2027-04-24T05:00:00.000Z')
    expect(lapsedNoticeKey('g2', 'America/Chicago', new Date('2027-04-24T15:00:00Z')).key).not.toBe(a.key)
  })
  it('old per-plan notices lose the erased child, and go when nobody is left', () => {
    const msg = 'Summit: parent consent not given for Kit (expired), Sam (declined)'
    expect(removeLapsedItem(msg, 'Kit')).toBe('Summit: parent consent not given for Sam (declined)')
    expect(removeLapsedItem('Summit: parent consent not given for Kit (expired)', 'Kit')).toBeNull()
    expect(removeLapsedItem(msg, 'Kitty')).toBe(msg)
  })
})

describe('F1: confirm links on the adult\'s own place page', () => {
  const now = new Date('2027-01-02T12:00:00Z')
  const ctx = { now, eventDay: '2027-04-24', zone: 'America/Chicago' }
  const requestedAt = new Date('2027-01-01T12:00:00Z')
  const kid = (over: Partial<PlaceChildRow>): PlaceChildRow => ({
    id: 'kit', firstName: 'Kit', status: 'REGISTERED', consent: 'PENDING', parentEmail: 'pam@example.com',
    consentTokenHash: null, consentRequestCount: 1, consentRequestedAt: requestedAt, ...over,
  })
  const linked = (id: string, first: string, over: Partial<PlaceChildRow> = {}) =>
    kid({ id, firstName: first, consentTokenHash: hashToken(consentTokenFor({ id, consentRequestCount: 1, consentRequestedAt: requestedAt })), ...over })

  it("gives the parent the email's signed link, covering siblings without their own", () => {
    const links = ownChildConsentLinks({ email: 'pam@example.com' }, [linked('kit', 'Kit'), kid({ id: 'lou', firstName: 'Lou' })], ctx)
    expect(links).toEqual([{ names: ['Kit', 'Lou'], token: consentTokenFor({ id: 'kit', consentRequestCount: 1, consentRequestedAt: requestedAt }) }])
  })
  it('matches by the parent email only (trimmed, any case), and never for another parent\'s child', () => {
    expect(ownChildConsentLinks({ email: ' PAM@example.com ' }, [linked('kit', 'Kit')], ctx)).toHaveLength(1)
    expect(ownChildConsentLinks({ email: 'pam@example.com' }, [linked('zoe', 'Zoe', { parentEmail: 'zed@example.com' })], ctx)).toEqual([])
    // QA C1: a row another parent marked 'Parent' (on confirming) is still not this adult's child.
    expect(ownChildConsentLinks({ email: 'pam@example.com' }, [Object.assign(linked('zoe', 'Zoe', { parentEmail: 'zed@example.com' }), { parentRelationship: 'Parent' })], ctx)).toEqual([])
    expect(ownChildConsentLinks({ email: null }, [linked('kit', 'Kit')], ctx)).toEqual([])
  })
  it('offers nothing for a dead link (resent, expired) or a child not pending', () => {
    expect(ownChildConsentLinks({ email: 'pam@example.com' }, [kid({ consentTokenHash: 'stale' })], ctx)).toEqual([])
    expect(ownChildConsentLinks({ email: 'pam@example.com' }, [linked('kit', 'Kit')], { ...ctx, now: new Date('2027-02-01T00:00:00Z') })).toEqual([])
    expect(ownChildConsentLinks({ email: 'pam@example.com' }, [linked('kit', 'Kit', { consent: 'CONFIRMED' })], ctx)).toEqual([])
  })
})

describe('F4: possessives and plurals in every guest email', () => {
  it('possessive', () => {
    expect(possessive('Max')).toBe("Max's")
    expect(possessive('James')).toBe("James's")
    expect(possessive('Ana and Ben')).toBe("Ana and Ben's")
  })

  it('adult with one child: singular subject and body', () => {
    const base = { first: 'Pam', event, consentUrl: 'c', placeUrl: 'p', releaseDay: '2027-01-14', waitlisted: false }
    const one = adultWithChildrenEmail({ ...base, childFirsts: ['Max'] })
    expect(one.subject).toBe("Please confirm your place and Max's place")
    expect(text(one.html)).not.toContain('their places')
    expect(text(one.html)).toContain("before Max's place is confirmed")
    expect(adultWithChildrenEmail({ ...base, childFirsts: ['James'] }).subject).toBe("Please confirm your place and James's place")
    const two = adultWithChildrenEmail({ ...base, childFirsts: ['Ana', 'Ben'] })
    expect(two.subject).toBe("Please confirm your place and Ana's and Ben's places")
    expect(text(two.html)).toContain('before their places are confirmed')
  })

  it('no email says "Max\'" or "James\'" or "their places" for one child', () => {
    const one = 'James'
    const mails = [
      consentRequestEmail({ parentFirst: 'P', childFirst: one, event, consentUrl: 'c', releaseDay: '2027-01-14' }),
      consentRequestEmail({ parentFirst: 'P', childFirst: one, event, consentUrl: 'c', releaseDay: '2027-01-14', bookedBy: 'Ann Lee' }),
      consentConfirmedEmail({ parentFirst: 'P', childFirsts: [one], pickup: 'Pam', event, placeUrl: 'p' }),
      consentReminderEmail({ parentFirst: 'P', childFirst: one, event, consentUrl: 'c', releaseDay: '2027-01-14' }),
      consentExpiredEmail({ parentFirst: 'P', childFirst: one, event, signupUrl: null }),
      placeOpenedEmail({ first: 'P', event, placeUrl: 'p', minor: { childFirst: one, consentUrl: 'c', releaseDay: '2027-01-14' } }),
      placeOpenedEmail({ first: 'P', event, placeUrl: 'p', minor: null, children: { childFirsts: [one], consentUrl: 'c', releaseDay: '2027-01-14' } }),
      placeCancelledEmail({ first: 'P', childFirst: one, event }),
      placeCancelledEmail({ first: 'P', childFirst: null, event, alsoChildren: [one] }),
      waitlistEmail({ first: 'P', childFirst: one, event, position: 2, placeUrl: 'p', bookedBy: 'Ann Lee' }),
      alreadySignedUpEmail({ first: 'P', childFirst: one, event, placeUrl: 'p' }),
      childrenAddedEmail({ first: 'P', own: [one], others: [], event, placeUrl: 'p', consentUrl: 'c', releaseDay: '2027-01-14', waitlisted: false, position: 1 }),
    ]
    for (const m of mails) {
      const all = `${m.subject} ${text(m.html)}`
      expect(all).not.toMatch(/James'(?!s)/)
      expect(all).not.toContain('their places')
      expect(all).toContain("James's")
    }
  })

  it('several children: plural verbs and places', () => {
    expect(alreadySignedUpEmail({ first: 'P', childFirst: 'Ana and Ben', event, placeUrl: 'p' }).subject).toBe('Ana and Ben are already signed up for Summit')
    expect(consentConfirmedEmail({ parentFirst: 'P', childFirsts: ['Ana', 'Ben'], pickup: 'Pam', event, placeUrl: 'p' }).subject).toBe("Ana's and Ben's places at Summit are confirmed")
    expect(placeCancelledEmail({ first: 'Pam', childFirst: null, event, alsoChildren: ['Ana', 'Ben'] }).subject).toBe('Your places at Summit are cancelled')
  })
})
