import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Closed means closed at every address, and a refused or failed count never reaches the visitor. */
const st = vi.hoisted(() => ({ problems: ['Not every part is built and switched on yet (stages 1 to 4).'] as string[], tallies: [] as string[], limited: false, version: { content: null as unknown } }))
const sw = vi.hoisted(() => ({ s1: true }))
vi.mock('@/lib/interests-switch', () => ({ get INTERESTS_STAGE_1() { return sw.s1 }, INTERESTS_STAGE_2: false, INTERESTS_STAGE_3: false, INTERESTS_STAGE_4: false }))
vi.mock('@/lib/interests/server', async () => {
  const real = await vi.importActual<typeof import('./server')>('./server')
  return {
    ...real,
    openingProblems: vi.fn(async () => st.problems),
    interestOpen: vi.fn(async () => st.problems.length === 0),
    liveVersion: vi.fn(async () => { throw new Error('a closed page must not load the content') }),
    interestReplier: vi.fn(async () => ({ person: null, replyBy: 'TEAM', inviterId: null })),
    inviterIdBySlug: vi.fn(async () => null),
    addTally: vi.fn(async (_k: string, _n: number, _i: string, e: string) => { st.tallies.push(e) }),
  }
})
vi.mock('@/lib/prisma', () => { const p = { interestVersion: { findFirst: vi.fn(async () => st.version) } }; return { default: p, prisma: p } })
const limits = vi.hoisted(() => [] as [string, number, number][])
vi.mock('@/lib/get-involved/server', () => ({ rateLimited: vi.fn((k: string, n: number, ms: number) => { limits.push([k, n, ms]); return st.limited }) }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/app/(landing)/join/[slug]/load', () => ({ viaParam: () => null }))

import { InterestClosed, InterestStartPage, interestMetadata } from '@/components/interests/start-page'
import { recordInterestEvent } from './event'
const interestEvent = (x: unknown) => recordInterestEvent(x, '1.2.3.4')
import { SEEDS } from './content'

beforeEach(() => { sw.s1 = true; st.problems = ['Not every part is built and switched on yet (stages 1 to 4).']; st.tallies = []; st.limited = false; st.version = { content: SEEDS.young } })

describe('closed pages', () => {
  it('every address gives the closed page and never loads the content', async () => {
    for (const kind of ['young', 'coach'] as const) {
      for (const parts of [undefined, ['someone'], ['unknown-slug'], ['a', 'b']]) {
        const el = await InterestStartPage({ kind, slugParts: parts })
        expect(el.type).toBe(InterestClosed)
      }
    }
  })
})

describe('page title', () => {
  it('closed: only NowTransformed, never indexed', async () => {
    for (const kind of ['young', 'coach'] as const) {
      const m = await interestMetadata(kind, ['someone'])
      expect(m.title).toBe('NowTransformed')
      expect(m.robots).toEqual({ index: false, follow: false })
    }
  })
})

describe('counts', () => {
  it('QA 4: about 1,000 counts per IP per 10 minutes (a classroom on one wifi)', async () => {
    st.problems = []
    limits.length = 0
    for (let i = 0; i < 130; i++) await interestEvent({ kind: 'young', versionNumber: 1, slug: null, event: i % 2 ? 'STARTED' : 'Q:p1' })
    expect(limits[0][1]).toBeGreaterThanOrEqual(1000)
    expect(limits[0][2]).toBe(10 * 60_000)
    expect(st.tallies).toHaveLength(130) // ten visits of 13 events
  })
  const ev = { kind: 'young', versionNumber: 1, slug: null, event: 'STARTED' }
  it('refused while closed', async () => {
    await interestEvent(ev)
    expect(st.tallies).toEqual([])
  })
  it('counted when open; a question id must be one of that version’s; answers can’t be sent', async () => {
    st.problems = []
    await interestEvent(ev)
    await interestEvent({ ...ev, event: 'Q:p1' })
    await interestEvent({ ...ev, event: 'Q:a1' })
    await interestEvent({ ...ev, event: 'make' })
    await interestEvent({ ...ev, answers: { theme: 'make' }, event: 'FINISHED' })
    expect(st.tallies).toEqual(['STARTED', 'Q:p1', 'FINISHED'])
  })
  it('the undo (stage 1 off) counts nothing and shows the closed page', async () => {
    st.problems = []
    sw.s1 = false
    await interestEvent(ev)
    expect(st.tallies).toEqual([])
    expect((await InterestStartPage({ kind: 'young' })).type).toBe(InterestClosed)
  })
  it('limited per IP, and never throws', async () => {
    st.problems = []
    st.limited = true
    await interestEvent(ev)
    expect(st.tallies).toEqual([])
    st.limited = false
    st.version = null as never
    await expect(interestEvent(ev)).resolves.toBeUndefined()
    await expect(interestEvent('nonsense')).resolves.toBeUndefined()
  })
})
