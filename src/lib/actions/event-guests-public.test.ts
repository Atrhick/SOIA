import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Event plans Phase 3, public sign-up. QA round 4, A1/A2: a sign-up whose email is already on the list changes
// NOTHING until the email's owner clicks the one-use "Add" link; the person at the form sees exactly what a new
// sign-up would see; no stored name reaches a parent address typed on the form.
process.env.GUEST_SIGNUP_MIN_MS = '0'

type Row = Record<string, unknown> & { id: string }
const { state, db, notify } = vi.hoisted(() => {
  const state = {
    registered: 8,
    waiting: 0,
    capacity: 10 as number | null,
    /** Guests already on the list, by dedupeKey. */
    onFile: new Map<string, Row>(),
    created: [] as Record<string, unknown>[],
    waitRows: [] as { id: string; waitlistedAt: Date; createdAt: Date; bookedById: string | null }[],
  }
  const byId = (id: string) => Array.from(state.onFile.values()).find((r) => r.id === id) ?? null
  const db = {
    eventGuest: {
      findFirst: vi.fn(async ({ where }: { where: { dedupeKey: string } }) => state.onFile.get(where.dedupeKey) ?? null),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; consentTokenHash?: string } }) => {
        if (where.id) return byId(where.id)
        return Array.from(state.onFile.values()).find((r) => r.consentTokenHash && r.consentTokenHash === where.consentTokenHash) ?? null
      }),
      count: vi.fn(async () => state.waiting),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { state.created.push(data); return data }),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; consentTokenHash?: string }; data: Record<string, unknown> }) => {
        const r = byId(where.id)
        if (!r || r.status === 'CANCELLED') return { count: 0 }
        if ('consentTokenHash' in where && r.consentTokenHash !== where.consentTokenHash) return { count: 0 }
        Object.assign(r, data)
        return { count: 1 }
      }),
    },
    auditLog: { create: vi.fn(async () => ({})) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  }
  const notify = { sendGuestMail: vi.fn(async () => true), sendPromotionEmails: vi.fn(async () => undefined), noticeConsentLapsed: vi.fn(async () => undefined) }
  return { state, db, notify }
})

const plan = () => ({
  id: 'P1', archivedAt: null, timeZone: 'America/Chicago', guestCapacity: state.capacity, signupOpen: true, minorsWelcome: true, signupApprovedAt: null, eventLeadId: 'L',
  event: { name: 'Summit', startDate: new Date('2027-04-24T08:30:00Z'), location: null, coachUserId: null },
})

vi.mock('@/lib/prisma', () => ({ prisma: db, default: db, withPushTag: (_t: string, fn: () => Promise<unknown>) => fn() }))
vi.mock('@/lib/get-involved/server', () => ({ clientIp: vi.fn(async () => '1.2.3.4'), rateLimited: vi.fn(() => false) }))
vi.mock('@/lib/event-plans/server', () => ({ eventPlanningOn: vi.fn(async () => true) }))
vi.mock('@/lib/event-plans/coach-events-server', () => ({ minorsAllowedOnPlan: vi.fn(async () => null), signupApprovalForPlan: vi.fn(() => 'NOT_NEEDED') }))
vi.mock('@/lib/event-plans/coach-events', () => ({ publicSignupState: vi.fn(() => 'OPEN') }))
vi.mock('@/lib/event-plans/guests-server', async () => {
  const consent = await vi.importActual<typeof import('@/lib/event-plans/guest-consent')>('@/lib/event-plans/guest-consent')
  const guests = await vi.importActual<typeof import('@/lib/event-plans/guests')>('@/lib/event-plans/guests')
  return {
    publicPlanBySlug: vi.fn(async () => plan()),
    publicPlanById: vi.fn(async () => plan()),
    eventWhen: vi.fn(() => ({ eventDay: '2027-04-24', time: '08:30', whenText: 'Sat 24 Apr 2027', startsAt: new Date('2027-04-24T13:30:00Z') })),
    signupWindowOpen: vi.fn(() => true),
    lockPlanGuests: vi.fn(async () => undefined),
    registeredCount: vi.fn(async () => state.registered),
    bumpGuestSeq: vi.fn(async () => 1),
    emailEventFor: vi.fn(async () => ({ planId: 'P1', eventName: 'Summit', whenText: 'Sat 24 Apr 2027', eventDay: '2027-04-24', zone: 'America/Chicago', location: null, priceNote: null, slug: 'summit', replyTo: null })),
    promoteWaitlist: vi.fn(async () => []),
    promotedWithTokens: vi.fn(() => []),
    bookerNameFor: vi.fn(async () => null),
    suppressedAmong: vi.fn(async () => new Set<string>()),
    waitlistRows: vi.fn(async () => state.waitRows),
    waitlistNumberOf: vi.fn(async (_tx: unknown, _p: string, id: string) => guests.waitlistNumbers(state.waitRows).get(id) ?? (state.waitRows.length ? 2 : 1)),
    addRequestFor: vi.fn(async (token: string, now = new Date()) => {
      const req = consent.openAddRequest(token)
      if (!req) return { state: 'GONE' }
      const adult = await db.eventGuest.findUnique({ where: { consentTokenHash: consent.hashToken(token) } })
      return consent.checkAddRequest(req, adult as never, now)
    }),
  }
})
vi.mock('@/lib/event-plans/guest-notify', () => notify)

import { confirmAddChildren, submitGuestSignup } from './event-guests-public'

type Bring = { firstName: string; lastName: string; mine: boolean; parentName?: string; parentEmail?: string }
function form(p: { first: string; last: string; email: string; bring: Bring[] }) {
  const f = new FormData()
  f.set('age', 'ADULT')
  f.set('firstName', p.first)
  f.set('lastName', p.last)
  f.set('email', p.email)
  f.set('bring', JSON.stringify(p.bring.map((b) => ({ parentName: '', parentEmail: '', ...b }))))
  return f
}

type Mail = { subject: string; html: string }
const mails = () => notify.sendGuestMail.mock.calls.map((c) => { const [to, m] = c as unknown as [string, Mail]; return { to, ...m } })
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
const addTokenIn = (html: string) => (html.match(/\/event-place\/add\/([A-Za-z0-9_-]+)/) ?? [])[1]

function addOnFile(r: Row & { dedupeKey: string }) {
  state.onFile.set(r.dedupeKey, { consentTokenHash: null, ...r })
}

beforeEach(() => {
  vi.clearAllMocks()
  state.registered = 8
  state.waiting = 0
  state.capacity = 10
  state.onFile = new Map()
  state.created = []
  state.waitRows = []
})
afterEach(() => { vi.useRealTimers() })

// Vera is #1 on the waiting list (her family of 3 waits for 3 places). The attacker types Vera's email and
// brings a "friend's child" Zed, with the attacker's own address as Zed's parent.
const VERA = { id: 'vera', dedupeKey: 'vera@example.com', createdAt: new Date('2027-01-01T00:00:00Z'), firstName: 'Vera', lastName: 'Qavictim', status: 'WAITLISTED', isMinor: false, email: 'vera@example.com', phone: null, planId: 'P1', parentName: null, parentEmail: null }
const attack = (email = 'vera@example.com') => form({ first: 'Mal', last: 'Lory', email, bring: [{ firstName: 'Zed', lastName: 'Kay', mine: false, parentName: 'Mal Lory', parentEmail: 'mal@evil.example' }] })

describe('A1: a stranger types an email already on the list', () => {
  for (const free of [1, 2]) {
    it(`changes nothing before the owner clicks (${free} free ${free === 1 ? 'place' : 'places'})`, async () => {
      state.registered = 10 - free
      state.waiting = 3
      state.waitRows = [{ id: 'vera', waitlistedAt: new Date('2027-01-01T00:00:00Z'), createdAt: new Date('2027-01-01T00:00:00Z'), bookedById: null }]
      addOnFile(VERA)
      const r = await submitGuestSignup('summit', attack())
      // Nothing saved, Vera untouched except the hash of the pending link.
      expect(state.created).toHaveLength(0)
      expect(state.onFile.get('vera@example.com')).toMatchObject({ status: 'WAITLISTED' })
      expect(state.onFile.get('vera@example.com')?.consentTokenHash).toMatch(/^[a-f0-9]{64}$/)
      // The attacker's typed parent address gets nothing; only the stored address hears about it.
      const sent = mails()
      expect(sent.map((m) => m.to)).toEqual(['vera@example.com'])
      expect(sent.filter((m) => m.to === 'mal@evil.example')).toHaveLength(0)
      expect(sent[0].subject).toBe('Add Zed to your sign-up for Summit?')
      expect(text(sent[0].html)).toContain('someone asked to add Zed to your sign-up')
      expect(text(sent[0].html)).toContain('If this was you, choose Add Zed')

      // The screen is the same as a brand-new sign-up of the same form.
      state.onFile = new Map()
      vi.clearAllMocks()
      const fresh = await submitGuestSignup('summit', attack('someone-new@example.com'))
      expect(r).toEqual({ success: true })
      expect(fresh).toEqual(r)
    })
  }

  it('after the owner clicks, emails to the typed parent use only names typed on the form', async () => {
    state.registered = 8
    addOnFile({ ...VERA, status: 'REGISTERED' })
    await submitGuestSignup('summit', attack())
    const token = addTokenIn(mails()[0].html)
    vi.clearAllMocks()
    const r = await confirmAddChildren(token)
    expect(r).toMatchObject({ success: true, status: 'REGISTERED', names: ['Zed'], others: ['Zed'] })
    const toTyped = mails().filter((m) => m.to === 'mal@evil.example')
    expect(toTyped).toHaveLength(1)
    const all = `${toTyped[0].subject} ${text(toTyped[0].html)}`
    expect(all).toContain('Mal Lory signed Zed up')
    expect(all).not.toContain('Vera')
    expect(all).not.toContain('Qavictim')
  })
})

describe('A1/A2: the owner (Pam) signs up again bringing Max', () => {
  const PAM = { id: 'pam', dedupeKey: 'pam@example.com', createdAt: new Date('2027-01-01T00:00:00Z'), firstName: 'Pam', lastName: 'Ray', status: 'REGISTERED', isMinor: false, email: 'pam@example.com', phone: null, planId: 'P1', parentName: null, parentEmail: null }
  const pamForm = () => form({ first: 'Pamela', last: 'Ray', email: 'pam@example.com', bring: [{ firstName: 'Max', lastName: 'Ray', mine: true }] })

  it('shows the neutral new-sign-up screen and emails Pam what will happen to Max', async () => {
    addOnFile(PAM)
    const r = await submitGuestSignup('summit', pamForm())
    expect(r).toEqual({ success: true })
    expect(state.created).toHaveLength(0)
    const [m] = mails()
    expect(m.to).toBe('pam@example.com')
    expect(text(m.html)).toContain('Hi Pam,')
    expect(text(m.html)).toContain('Max gets a place straight away')
    expect(text(m.html)).toContain('ask you, as their parent or guardian, to confirm')
  })

  it("a genuine click attaches Max to Pam's sign-up and sends his consent request", async () => {
    addOnFile(PAM)
    await submitGuestSignup('summit', pamForm())
    const token = addTokenIn(mails()[0].html)
    expect(token).toBeTruthy()
    vi.clearAllMocks()
    const r = await confirmAddChildren(token)
    expect(r).toMatchObject({ success: true, status: 'REGISTERED', names: ['Max'], own: ['Max'] })
    expect(state.created).toHaveLength(1)
    expect(state.created[0]).toMatchObject({ firstName: 'Max', bookedById: 'pam', status: 'REGISTERED', consent: 'PENDING', parentEmail: 'pam@example.com', parentName: 'Pam Ray', parentRelationship: 'Parent' })
    expect(state.created[0].consentTokenHash).toMatch(/^[a-f0-9]{64}$/)
    const [m] = mails()
    expect(m.to).toBe('pam@example.com')
    expect(m.subject).toBe("Please confirm Max's place at Summit")
    expect(m.html).toContain('/event-consent/')
  })

  it('the link works once', async () => {
    addOnFile(PAM)
    await submitGuestSignup('summit', pamForm())
    const token = addTokenIn(mails()[0].html)
    expect(await confirmAddChildren(token)).toMatchObject({ success: true })
    expect(state.created).toHaveLength(1)
    expect(await confirmAddChildren(token)).toEqual({ error: 'This link is no longer valid.' })
    expect(state.created).toHaveLength(1)
  })

  it('a newer request replaces the older link', async () => {
    addOnFile(PAM)
    await submitGuestSignup('summit', pamForm())
    const first = addTokenIn(mails()[0].html)
    await submitGuestSignup('summit', pamForm())
    const second = addTokenIn(mails()[1].html)
    expect(await confirmAddChildren(first)).toEqual({ error: 'This link is no longer valid.' })
    expect(await confirmAddChildren(second)).toMatchObject({ success: true })
  })

  it('the link expires after 7 days', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-02-01T12:00:00Z'))
    addOnFile(PAM)
    await submitGuestSignup('summit', pamForm())
    const token = addTokenIn(mails()[0].html)
    vi.setSystemTime(new Date('2027-02-08T12:00:01Z'))
    const r = await confirmAddChildren(token)
    expect(r).toMatchObject({ expired: true })
    expect(state.created).toHaveLength(0)
  })

  it('a tampered link is refused', async () => {
    addOnFile(PAM)
    await submitGuestSignup('summit', pamForm())
    const token = addTokenIn(mails()[0].html)
    const bad = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA')
    expect(await confirmAddChildren(bad)).toEqual({ error: 'This link is no longer valid.' })
    expect(state.created).toHaveLength(0)
  })

  it('with nobody new, only says "already signed up" (to the address on file)', async () => {
    addOnFile(PAM)
    await submitGuestSignup('summit', form({ first: 'Pamela', last: 'Ray', email: 'pam@example.com', bring: [] }))
    expect(state.created).toHaveLength(0)
    const [m] = mails()
    expect(m.to).toBe('pam@example.com')
    expect(m.subject).toBe("You're already signed up for Summit")
  })
})

describe('A4: the waiting-list number counts groups', () => {
  it('a new solo sign-up behind one waiting family of three is number 2', async () => {
    state.registered = 10
    state.waiting = 3
    const t = new Date('2027-01-01T00:00:00Z')
    state.waitRows = [
      { id: 'tia', waitlistedAt: t, createdAt: t, bookedById: null },
      { id: 'uli', waitlistedAt: t, createdAt: t, bookedById: 'tia' },
      { id: 'vin', waitlistedAt: t, createdAt: t, bookedById: 'tia' },
    ]
    await submitGuestSignup('summit', form({ first: 'Sol', last: 'Oh', email: 'sol@example.com', bring: [] }))
    const [m] = mails()
    expect(text(m.html)).toContain("You're number 2 on the waiting list")
  })
})

describe('B1: one neutral answer for every sign-up, with no outcome in it', () => {
  const minorForm = () => {
    const f = new FormData()
    f.set('age', 'MINOR')
    f.set('firstName', 'Kit')
    f.set('lastName', 'Ray')
    f.set('parentName', 'Pam Ray')
    f.set('parentEmail', 'pam@example.com')
    f.set('parentKnows', 'on')
    return f
  }
  const cases: [string, () => void, () => FormData][] = [
    ['an adult with a place', () => { state.registered = 0 }, () => form({ first: 'Sol', last: 'Oh', email: 'sol@example.com', bring: [] })],
    ['an adult on the waiting list', () => { state.registered = 10 }, () => form({ first: 'Sol', last: 'Oh', email: 'sol@example.com', bring: [] })],
    ['an adult bringing children, waiting', () => { state.registered = 9 }, () => form({ first: 'Ned', last: 'Oh', email: 'ned@example.com', bring: [{ firstName: 'Ana', lastName: 'Oh', mine: true }, { firstName: 'Pia', lastName: 'Lu', mine: false, parentName: 'Lu Lu', parentEmail: 'lu@example.com' }] })],
    ['an under-18 with a place (held for consent)', () => { state.registered = 0 }, minorForm],
    ['an under-18 on the waiting list', () => { state.registered = 10 }, minorForm],
  ]
  for (const [name, setup, make] of cases) {
    it(`${name}: { success: true } and nothing else`, async () => {
      setup()
      const r = await submitGuestSignup('summit', make())
      expect(r).toEqual({ success: true })
      // The emails still carry the outcome.
      expect(notify.sendGuestMail).toHaveBeenCalled()
    })
  }

  it('keeps the minimum answer time (1.5 s by default)', async () => {
    const before = process.env.GUEST_SIGNUP_MIN_MS
    process.env.GUEST_SIGNUP_MIN_MS = '60'
    const t = Date.now()
    await submitGuestSignup('summit', form({ first: 'Sol', last: 'Oh', email: 'sol@example.com', bring: [] }))
    expect(Date.now() - t).toBeGreaterThanOrEqual(55)
    process.env.GUEST_SIGNUP_MIN_MS = before
  })
})

describe('B7: a waiting adult asks to add a child', () => {
  it("the Add email sizes the wait by the whole group: Uma, her Tia already waiting, and Vin (3)", async () => {
    state.registered = 10
    state.waiting = 2
    const t = new Date('2027-01-01T00:00:00Z')
    state.waitRows = [
      { id: 'uma', waitlistedAt: t, createdAt: t, bookedById: null },
      { id: 'tia', waitlistedAt: t, createdAt: t, bookedById: 'uma' },
    ]
    addOnFile({ id: 'uma', dedupeKey: 'uma@example.com', createdAt: t, firstName: 'Uma', lastName: 'Fay', status: 'WAITLISTED', isMinor: false, email: 'uma@example.com', phone: null, planId: 'P1', parentName: null, parentEmail: null })
    const r = await submitGuestSignup('summit', form({ first: 'Uma', last: 'Fay', email: 'uma@example.com', bring: [{ firstName: 'Vin', lastName: 'Fay', mine: true }] }))
    expect(r).toEqual({ success: true })
    const [m] = mails()
    expect(text(m.html)).toContain('when enough places open for all of you (3)')
    expect(text(m.html)).not.toContain('a place opens')
  })
})

describe('QA D2: the Add email decides own vs other parent by email, not by the tick', () => {
  const QUINN = { id: 'quinn', dedupeKey: 'quinn@example.com', createdAt: new Date('2027-01-01T00:00:00Z'), firstName: 'Quinn', lastName: 'Lane', status: 'REGISTERED', isMinor: false, email: 'quinn@example.com', phone: null, planId: 'P1', parentName: null, parentEmail: null }

  it('a mixed group gives each child the right wording', async () => {
    addOnFile(QUINN)
    await submitGuestSignup('summit', form({
      first: 'Quinn', last: 'Lane', email: 'quinn@example.com',
      bring: [{ firstName: 'Rae', lastName: 'Lane', mine: true }, { firstName: 'Sid', lastName: 'Moss', mine: false, parentName: 'Tess Moss', parentEmail: 'tess@example.com' }],
    }))
    const [m] = mails()
    expect(m.to).toBe('quinn@example.com')
    const t = text(m.html)
    expect(t).toContain("Because Rae is under 18, we'll then ask you, as Rae's parent or guardian, to confirm.")
    expect(t).toContain("For Sid, we'll then email the parent named on the form to confirm.")
    expect(t).not.toContain("Because they're under 18")
    expect(t).not.toContain('as their parent')
  })

  it('a child ticked "not mine" but given the adult\'s own email is the adult\'s own', async () => {
    addOnFile(QUINN)
    await submitGuestSignup('summit', form({
      first: 'Quinn', last: 'Lane', email: 'quinn@example.com',
      bring: [{ firstName: 'Rae', lastName: 'Lane', mine: false, parentName: 'Quinn Lane', parentEmail: ' Quinn@Example.com ' }],
    }))
    const t = text(mails()[0].html)
    expect(t).toContain("Because they're under 18, we'll then ask you, as their parent or guardian, to confirm.")
    expect(t).not.toContain('parent named on the form')
    // After the click, Rae is Quinn's own too (her consent request goes to Quinn; no "other parent" email).
    const token = addTokenIn(mails()[0].html)
    vi.clearAllMocks()
    const r = await confirmAddChildren(token)
    expect(r).toMatchObject({ success: true, own: ['Rae'], others: [] })
    expect(mails().map((x) => x.to)).toEqual(['quinn@example.com'])
  })
})
