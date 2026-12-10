import { beforeEach, describe, expect, it, vi } from 'vitest'

// QA C1 / C2 (final QA round): "is this my child?" is decided ONLY by the child's parent email matching the
// booker's email (trimmed, lower-cased), never by parentRelationship. Ned signs up with his Ana and Lu's Pia;
// Lu confirms consent for Pia (which stores parentRelationship 'Parent' on Pia); Ned then cancels his place.
// Lu must still be told that Pia's place is cancelled. Then Pia's cancelled place page offers no pickup change.
process.env.GUEST_SIGNUP_MIN_MS = '0'

type Row = Record<string, unknown> & { id: string }
const { state, db, notify } = vi.hoisted(() => {
  const state = { rows: [] as Row[] }
  const PLAN = { id: 'P1', timeZone: 'America/Chicago', archivedAt: null, event: { name: 'Summit', startDate: new Date('2027-04-24T13:30:00Z'), location: null } }
  const lower = (v: unknown) => String(v ?? '').trim().toLowerCase()
  // Enough of Prisma's where clause for these actions: equality, in, not, equals+insensitive, OR.
  const matches = (r: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, cond]) => {
      if (k === 'OR') return (cond as Record<string, unknown>[]).some((w) => matches(r, w))
      if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
        const c = cond as Record<string, unknown>
        if ('in' in c) return (c.in as unknown[]).includes(r[k])
        if ('not' in c) return c.not === null ? r[k] != null : r[k] !== c.not
        if ('equals' in c) return c.mode === 'insensitive' ? lower(r[k]) === lower(c.equals) : r[k] === c.equals
        return true
      }
      return r[k] === cond
    })
  const withPlan = (r: Row | undefined, include?: unknown) => (r ? (include ? { ...r, plan: PLAN } : r) : null)
  const db = {
    eventGuest: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => state.rows.find((r) => matches(r, where)) ?? null),
      findUnique: vi.fn(async ({ where, include }: { where: Record<string, unknown>; include?: unknown }) => withPlan(state.rows.find((r) => matches(r, where)), include)),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => state.rows.filter((r) => matches(r, where))),
      count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => state.rows.filter((r) => matches(r, where)).length),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { state.rows.push({ ...(data as Row) }); return data }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = state.rows.filter((r) => matches(r, where))
        hit.forEach((r) => Object.assign(r, data))
        return { count: hit.length }
      }),
    },
    auditLog: { create: vi.fn(async () => ({})) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  }
  const notify = { sendGuestMail: vi.fn(async () => true), sendPromotionEmails: vi.fn(async () => undefined), noticeConsentLapsed: vi.fn(async () => undefined) }
  return { state, db, notify }
})

const plan = () => ({
  id: 'P1', archivedAt: null, timeZone: 'America/Chicago', guestCapacity: 10, signupOpen: true, minorsWelcome: true, signupApprovedAt: null, eventLeadId: 'L',
  event: { name: 'Summit', startDate: new Date('2027-04-24T13:30:00Z'), location: null, coachUserId: null },
})

vi.mock('@/lib/prisma', () => ({ prisma: db, default: db, withPushTag: (_t: string, fn: () => Promise<unknown>) => fn() }))
vi.mock('@/lib/get-involved/server', () => ({ clientIp: vi.fn(async () => '1.2.3.4'), rateLimited: vi.fn(() => false) }))
vi.mock('@/lib/event-plans/server', () => ({ eventPlanningOn: vi.fn(async () => true) }))
vi.mock('@/lib/event-plans/coach-events-server', () => ({ minorsAllowedOnPlan: vi.fn(async () => null), signupApprovalForPlan: vi.fn(() => 'NOT_NEEDED') }))
vi.mock('@/lib/event-plans/coach-events', () => ({ publicSignupState: vi.fn(() => 'OPEN') }))
vi.mock('@/lib/event-plans/guests-server', () => ({
  publicPlanBySlug: vi.fn(async () => plan()),
  publicPlanById: vi.fn(async () => plan()),
  eventWhen: vi.fn(() => ({ eventDay: '2027-04-24', time: '08:30', whenText: 'Sat 24 Apr 2027', startsAt: new Date('2027-04-24T13:30:00Z') })),
  signupWindowOpen: vi.fn(() => true),
  lockPlanGuests: vi.fn(async () => undefined),
  registeredCount: vi.fn(async () => state.rows.filter((r) => r.status === 'REGISTERED').length),
  bumpGuestSeq: vi.fn(async () => 1),
  emailEventFor: vi.fn(async () => ({ planId: 'P1', eventName: 'Summit', whenText: 'Sat 24 Apr 2027', eventDay: '2027-04-24', zone: 'America/Chicago', location: null, priceNote: null, slug: 'summit', replyTo: null })),
  promoteWaitlist: vi.fn(async () => []),
  promotedWithTokens: vi.fn(() => []),
  bookerNameFor: vi.fn(async () => null),
  suppressedAmong: vi.fn(async () => new Set<string>()),
  waitlistRows: vi.fn(async () => []),
  waitlistNumberOf: vi.fn(async () => 1),
  addRequestFor: vi.fn(async () => ({ state: 'GONE' })),
}))
vi.mock('@/lib/event-plans/guest-notify', () => notify)
// The page is tested by the props it hands the (client) view.
vi.mock('@/components/event-guests/place-view', () => ({ GuestPlaceView: () => null }))

import { cancelMyPlace, confirmGuestConsent, submitGuestSignup, updatePickup } from './event-guests-public'
import GuestPlacePage from '@/app/(public)/event-place/[token]/page'
import { hashToken, placeTokenFor } from '@/lib/event-plans/guest-consent'
import * as React from 'react'

// The test runner compiles JSX with the classic runtime (React.createElement), as Next does not.
;(globalThis as { React?: typeof React }).React = React

type Mail = { subject: string; html: string }
const mails = () => notify.sendGuestMail.mock.calls.map((c) => { const [to, m] = c as unknown as [string, Mail]; return { to, ...m } })
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ')
const linkIn = (html: string, path: 'event-consent' | 'event-place') => (html.match(new RegExp(`/${path}/([a-f0-9]{64})`)) ?? [])[1]
const row = (first: string) => state.rows.find((r) => r.firstName === first) as Row

function nedForm() {
  const f = new FormData()
  f.set('age', 'ADULT')
  f.set('firstName', 'Ned')
  f.set('lastName', 'Oh')
  // Typed with spaces and capitals: the own-child check trims and lower-cases both sides.
  f.set('email', 'ned@example.com')
  f.set('bring', JSON.stringify([
    { firstName: 'Ana', lastName: 'Oh', mine: true, parentName: '', parentEmail: '' },
    { firstName: 'Pia', lastName: 'Lu', mine: false, parentName: 'Lu Lu', parentEmail: 'lu@example.com' },
  ]))
  return f
}
function luConsent() {
  const f = new FormData()
  for (const [k, v] of Object.entries({ pickupName: 'Lu Lu', photoConsent: 'no', relationship: 'Parent', signature: 'Lu Lu', agree: 'on' })) f.set(k, v)
  return f
}

async function nedSignsUpAndLuConfirms() {
  expect(await submitGuestSignup('summit', nedForm())).toEqual({ success: true })
  const toLu = mails().find((m) => m.to === 'lu@example.com')
  const consent = linkIn(toLu?.html ?? '', 'event-consent')
  expect(consent).toBeTruthy()
  expect(await confirmGuestConsent(consent, luConsent())).toEqual({ success: true })
  expect(row('Pia')).toMatchObject({ consent: 'CONFIRMED', parentRelationship: 'Parent', pickupName: 'Lu Lu' })
  const nedPlace = linkIn(mails().find((m) => m.to === 'ned@example.com')?.html ?? '', 'event-place')
  expect(nedPlace).toBeTruthy()
  vi.clearAllMocks()
  return nedPlace
}

beforeEach(() => {
  vi.clearAllMocks()
  state.rows = []
})

describe('QA C1: Ned cancels after Lu confirmed consent for Pia', () => {
  it("Lu still gets Pia's cancellation email; Ana (Ned's own) is only named in Ned's", async () => {
    const nedPlace = await nedSignsUpAndLuConfirms()
    const r = await cancelMyPlace(nedPlace)
    expect(r).toMatchObject({ success: true })
    expect(state.rows.every((x) => x.status === 'CANCELLED')).toBe(true)
    const sent = mails()
    expect(sent.map((m) => m.to).sort()).toEqual(['lu@example.com', 'ned@example.com'])
    const toLu = sent.find((m) => m.to === 'lu@example.com') as Mail
    expect(toLu.subject).toContain("Pia's place at Summit is cancelled")
    expect(text(toLu.html)).not.toContain('Ana')
    expect(text((sent.find((m) => m.to === 'ned@example.com') as Mail).html)).toContain("your place and Ana's and Pia's places")
  })

  it('a booker whose stored email has spaces and capitals still counts their own child as theirs', async () => {
    await nedSignsUpAndLuConfirms()
    const ned = row('Ned')
    ned.email = '  NED@Example.com '
    const r = await cancelMyPlace(placeTokenFor({ id: ned.id, createdAt: ned.createdAt as Date }))
    expect(r).toMatchObject({ success: true })
    expect(mails().map((m) => m.to).sort()).toEqual(['  NED@Example.com ', 'lu@example.com'])
  })
})

describe("QA C1: the place page's own-child view", () => {
  it("on Ned's page Ana is his to confirm; Pia (another parent's, even marked 'Parent') reads 'Waiting for their parent'", async () => {
    expect(await submitGuestSignup('summit', nedForm())).toEqual({ success: true })
    // A row whose parentRelationship says 'Parent' though the parent email is Lu's: it must not count as Ned's.
    row('Pia').parentRelationship = 'Parent'
    const nedPlace = linkIn(mails().find((m) => m.to === 'ned@example.com')?.html ?? '', 'event-place')
    const el = (await GuestPlacePage({ params: { token: nedPlace } })) as { props: Record<string, unknown> }
    const brought = el.props.brought as { firstName: string; consent: string }[]
    expect(brought).toEqual([
      expect.objectContaining({ firstName: 'Ana', consent: 'Waiting for you to confirm' }),
      expect.objectContaining({ firstName: 'Pia', consent: 'Waiting for their parent' }),
    ])
    const links = el.props.confirmLinks as { names: string[] }[]
    expect(links.flatMap((l) => l.names)).toEqual(['Ana'])
  })
})

describe('QA C2: a cancelled child has no pickup to show or change', () => {
  it("Pia's own place page shows no pickup once Ned cancelled, and updatePickup refuses", async () => {
    const nedPlace = await nedSignsUpAndLuConfirms()
    const pia = row('Pia')
    const piaPlace = placeTokenFor({ id: pia.id, createdAt: pia.createdAt as Date })
    expect(pia.manageTokenHash).toBe(hashToken(piaPlace))
    const before = (await GuestPlacePage({ params: { token: piaPlace } })) as { props: Record<string, unknown> }
    expect(before.props.pickupName).toBe('Lu Lu')
    await cancelMyPlace(nedPlace)
    const after = (await GuestPlacePage({ params: { token: piaPlace } })) as { props: Record<string, unknown> }
    expect(after.props.status).toMatchObject({ value: 'CANCELLED' })
    expect(after.props.pickupName).toBeNull()
    const f = new FormData()
    f.set('pickupName', 'Someone Else')
    expect(await updatePickup(piaPlace, f)).toHaveProperty('error')
  })
})
