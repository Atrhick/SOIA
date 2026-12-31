import { beforeEach, describe, expect, it, vi } from 'vitest'

const sw = vi.hoisted(() => ({ s1: true, s2: true, s3: true, s4: true }))
vi.mock('@/lib/interests-switch', () => ({
  get INTERESTS_STAGE_1() { return sw.s1 }, get INTERESTS_STAGE_2() { return sw.s2 },
  get INTERESTS_STAGE_3() { return sw.s3 }, get INTERESTS_STAGE_4() { return sw.s4 },
}))

const db = vi.hoisted(() => ({
  feature: { isEnabled: true, settings: { youngOpen: true, coachOpen: true } } as { isEnabled: boolean; settings: unknown } | null,
  pages: { privacy: 'Our real privacy policy.', terms: 'Our real terms.' } as Record<string, string | null>,
  live: 1,
  users: {} as Record<string, unknown>,
}))
vi.mock('@/lib/prisma', () => {
  const p = {
    featureConfig: { findUnique: vi.fn(async () => db.feature) },
    sitePage: { findUnique: vi.fn(async ({ where }: { where: { slug: string } }) => (db.pages[where.slug] == null ? null : { content: db.pages[where.slug] })) },
    interestVersion: { count: vi.fn(async () => db.live) },
    user: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => db.users[where.id] ?? null) },
  }
  return { default: p, prisma: p }
})
const safety = vi.hoisted(() => ({ contactName: 'Pat Lee', contactPhone: '702-555-0100', backupName: 'Sam Roe', backupPhone: '702-555-0199' }))
vi.mock('@/lib/coach-path/safety-page-server', () => ({ loadSafetyPage: vi.fn(async () => ({ ...safety, text: '', publishedAt: null, publishedById: null, updatedAt: null })) }))
vi.mock('@/lib/get-involved/server', () => ({ userDisplayName: vi.fn(async (id: string) => ({ first: (db.users[id] as { first?: string })?.first ?? '' })) }))
vi.mock('@/lib/get-involved/offer', () => ({
  getInviteProfile: vi.fn(async (id: string) => {
    const u = db.users[id] as { photo?: boolean; why?: string | null }
    return { photoUrl: u?.photo ? `/api/invite-photo/${id}` : null, why: u?.why ?? null }
  }),
}))

import { interestReplier, openingProblems, tallyEventOk } from './server'
import { SEEDS } from './content'

beforeEach(() => {
  Object.assign(sw, { s1: true, s2: true, s3: true, s4: true })
  db.feature = { isEnabled: true, settings: { youngOpen: true, coachOpen: true } }
  db.pages = { privacy: 'Our real privacy policy.', terms: 'Our real terms.' }
  db.live = 1
  Object.assign(safety, { contactName: 'Pat Lee', contactPhone: '702-555-0100', backupName: 'Sam Roe', backupPhone: '702-555-0199' })
})

describe('rule 15: can’t be opened to the public until everything is in place', () => {
  it('everything in place: open', async () => {
    expect(await openingProblems('young')).toEqual([])
  })
  it('stage 1 as shipped (stages 3 and 4 off): closed, whatever the toggles say', async () => {
    sw.s2 = false; sw.s3 = false; sw.s4 = false
    expect(await openingProblems('young')).toEqual(['Not every part is built and switched on yet (stages 1 to 4).'])
  })
  it('each missing piece keeps it closed, with the reason', async () => {
    db.feature = { isEnabled: false, settings: { youngOpen: true } }
    expect(await openingProblems('young')).toEqual(['The Interests feature is switched off.'])
    db.feature = { isEnabled: true, settings: { youngOpen: true, coachOpen: false } }
    expect(await openingProblems('coach')).toEqual(['This assessment is closed.'])
    expect(await openingProblems('young')).toEqual([])
    db.feature = null
    expect(await openingProblems('young')).toContain('The Interests feature is switched off.')
  })
  it('the Privacy Policy and Terms need real content (not missing, the default, "being prepared" or [placeholder])', async () => {
    const { DEFAULT_PAGES } = await import('@/lib/site-pages-defaults')
    for (const bad of [null, '', DEFAULT_PAGES.privacy.content, 'Privacy Policy content is being prepared.', 'We keep [what we keep] for [how long].']) {
      db.pages = { privacy: bad, terms: 'Our real terms.' }
      expect(await openingProblems('young')).toEqual(['The Privacy Policy needs real content.'])
    }
    db.pages = { privacy: 'Ours.', terms: DEFAULT_PAGES.terms.content }
    expect(await openingProblems('young')).toEqual(['The Terms need real content.'])
  })
  it('the safety contact and backup must be filled in', async () => {
    safety.backupPhone = ''
    expect(await openingProblems('young')).toEqual(['The safety contact and backup (name and phone) need filling in.'])
  })
  it('nothing published: closed', async () => {
    db.live = 0
    expect(await openingProblems('coach')).toEqual(['No version has been published yet.'])
  })
})

// ---------- rule 6: link cases ----------

const coach = (over: Record<string, unknown> = {}, path: Record<string, unknown> | null = { readyAt: new Date(), bgStatus: 'CLEAR', pausedAt: null }) => ({
  id: 'c', status: 'ACTIVE', role: 'COACH', extraRoles: [], invitePageOffAt: null, first: 'Rhea', photo: true, why: 'I had nobody at 19.',
  coachProfile: { id: 'cp', coachPath: path }, ambassadorProfile: null, ...over,
})
const amb = (over: Record<string, unknown> = {}) => ({ id: 'a', status: 'ACTIVE', role: 'AMBASSADOR', extraRoles: [], invitePageOffAt: null, first: 'Robin', photo: false, why: null, coachProfile: null, ambassadorProfile: { id: 'ap' }, ...over })

describe('interestReplier: who is shown and who replies', () => {
  const cases: [string, unknown, 'young' | 'coach', { shown: boolean; role?: string; replyBy: 'COACH' | 'TEAM'; photo?: boolean; why?: boolean }][] = [
    ['Ready coach with photo and line, young', coach(), 'young', { shown: true, role: 'COACH', replyBy: 'COACH', photo: true, why: true }],
    ['coach without photo', coach({ photo: false }), 'young', { shown: true, role: 'COACH', replyBy: 'COACH', photo: false }],
    ['coach without a line', coach({ why: null }), 'coach', { shown: true, role: 'COACH', replyBy: 'COACH', why: false }],
    ['ambassador: shown, the team replies', amb(), 'young', { shown: true, role: 'AMBASSADOR', replyBy: 'TEAM', photo: false }],
    ['under-18 ambassador with the invite page on', amb({ first: 'Kai' }), 'young', { shown: true, role: 'AMBASSADOR', replyBy: 'TEAM' }],
    ['under-18 ambassador without the parent’s tick (page off)', amb({ invitePageOffAt: new Date() }), 'young', { shown: false, replyBy: 'TEAM' }],
    ['not-Ready coach on the young one: shown, the team replies', coach({}, { readyAt: null, bgStatus: 'PENDING', pausedAt: null }), 'young', { shown: true, role: 'COACH', replyBy: 'TEAM' }],
    ['not-Ready coach on the coach one: replies', coach({}, null), 'coach', { shown: true, role: 'COACH', replyBy: 'COACH' }],
    ['paused coach: never shown', coach({}, { readyAt: new Date(), bgStatus: 'CLEAR', pausedAt: new Date() }), 'coach', { shown: false, replyBy: 'TEAM' }],
    ['paused coach who is also an ambassador: never shown', coach({ extraRoles: ['AMBASSADOR'], ambassadorProfile: { id: 'x' } }, { readyAt: new Date(), bgStatus: 'CLEAR', pausedAt: new Date() }), 'young', { shown: false, replyBy: 'TEAM' }],
    ['NOT_CLEAR coach: never shown', coach({}, { readyAt: null, bgStatus: 'NOT_CLEAR', pausedAt: null }), 'coach', { shown: false, replyBy: 'TEAM' }],
    ['switched-off login', coach({ status: 'INACTIVE' }), 'young', { shown: false, replyBy: 'TEAM' }],
    ['coach role removed, nothing else held', coach({ role: 'PARENT' }), 'coach', { shown: false, replyBy: 'TEAM' }],
    ['coach role removed but still an ambassador', amb({ role: 'AMBASSADOR', coachProfile: { id: 'cp', coachPath: null } }), 'coach', { shown: true, role: 'AMBASSADOR', replyBy: 'TEAM' }],
    ['unknown user', null, 'young', { shown: false, replyBy: 'TEAM' }],
  ]
  for (const [name, user, kind, want] of cases) {
    it(name, async () => {
      db.users = user ? { u1: { ...(user as object), id: 'u1' } } : {}
      const r = await interestReplier(kind, 'u1')
      expect(r.replyBy).toBe(want.replyBy)
      expect(!!r.person).toBe(want.shown)
      if (want.role) expect(r.person!.role).toBe(want.role)
      if (want.photo !== undefined) expect(!!r.person!.photoUrl).toBe(want.photo)
      if (want.why !== undefined) expect(!!r.person!.why).toBe(want.why)
      if (!want.shown) expect(r.inviterId).toBeNull()
    })
  }
  it('no link: the team version', async () => {
    expect(await interestReplier('young', null)).toEqual({ person: null, replyBy: 'TEAM', inviterId: null })
  })
})

describe('counted events', () => {
  it('only the known events, and question ids from that version', () => {
    expect(tallyEventOk(SEEDS.young, 'STARTED')).toBe(true)
    expect(tallyEventOk(SEEDS.young, 'Q:p1')).toBe(true)
    expect(tallyEventOk(SEEDS.young, 'Q:a1')).toBe(false) // a coach question
    expect(tallyEventOk(SEEDS.coach, 'Q:now')).toBe(true)
    expect(tallyEventOk(SEEDS.young, 'Q:')).toBe(false)
    expect(tallyEventOk(SEEDS.young, 'answer:make')).toBe(false)
  })
})
