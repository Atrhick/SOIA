import { beforeEach, describe, expect, it, vi } from 'vitest'

const st = vi.hoisted(() => ({
  settings: { courseId: 'cr' } as Record<string, unknown> | null,
  course: { id: 'cr', title: 'Coach Ready', status: 'PUBLISHED', allowedRoles: ['COACH'] } as Record<string, unknown> | null,
  passedAt: null as Date | null,
  progress: [] as { contentBlockId: string; state: unknown; finishedAt?: Date | null }[],
  writes: [] as unknown[],
  refreshed: [] as string[],
  pathRow: null as Record<string, unknown> | null,
}))
const q = (id: string) => ({ id, text: `Q ${id}`, why: '', lookBack: '', options: [{ id: `${id}1`, text: 'right', why: '', correct: true }, { id: `${id}2`, text: 'wrong', why: '', correct: false }] })
vi.mock('@/lib/prisma', () => ({
  default: {
    featureConfig: { findUnique: vi.fn(async () => (st.settings ? { settings: st.settings } : null)) },
    lMSCourse: { findUnique: vi.fn(async () => st.course) },
    lMSContentBlock: { findMany: vi.fn(async () => [{ id: 'b1', lessonId: 'l1', content: { questions: [q('a'), q('b')] } }, { id: 'b2', lessonId: 'l2', content: { questions: [q('c')] } }]) },
    lMSQuizProgress: { findMany: vi.fn(async () => st.progress) },
    coachProfile: { findUnique: vi.fn(async () => ({ id: 'coach1', coachPath: { coachReadyPassedAt: st.passedAt } })) },
    coachPath: {
      findUnique: vi.fn(async () => st.pathRow),
      upsert: vi.fn(async (a: unknown) => { st.writes.push(['upsert', a]) }),
      updateMany: vi.fn(async (a: { data: { coachReadyPassedAt: Date } }) => { st.writes.push(['updateMany', a]); st.passedAt = a.data.coachReadyPassedAt; return { count: 1 } }),
    },
    auditLog: { create: vi.fn(async () => ({})) },
  },
}))
vi.mock('./server', () => ({ refreshCoachReady: vi.fn(async (id: string) => { st.refreshed.push(id); return 'SAME' }) }))

import { checkCoachReadyPass, coachPathLinkWanted, coachReadyRetry } from './coach-ready'

const qs = (best: Record<string, boolean>, revealed: Record<string, boolean> = {}) => ({
  round: 1, rounds: 1, finishedAt: null,
  questions: Object.fromEntries(Object.keys(best).map((k) => [k, { firstTry: best[k], best: best[k], tries: 1, roundFirst: best[k], roundDone: true, revealed: !!revealed[k], roundMisses: 0, picked: [] }])),
})

beforeEach(() => {
  st.settings = { courseId: 'cr' }
  st.course = { id: 'cr', title: 'Coach Ready', status: 'PUBLISHED', allowedRoles: ['COACH'] }
  st.passedAt = null; st.progress = []; st.writes = []; st.refreshed = []; st.pathRow = null
})

describe('checkCoachReadyPass', () => {
  it('every question right in every quiz: writes the pass once and recomputes Ready', async () => {
    st.progress = [{ contentBlockId: 'b1', state: qs({ a: true, b: true }) }, { contentBlockId: 'b2', state: qs({ c: true }) }]
    expect(await checkCoachReadyPass('u1')).toBe(true)
    expect(st.passedAt).toBeInstanceOf(Date)
    expect(st.refreshed).toEqual(['coach1'])
    st.writes = []
    expect(await checkCoachReadyPass('u1')).toBe(true)
    expect(st.writes).toEqual([])
  })
  it('an answer shown after two misses does not count', async () => {
    st.progress = [{ contentBlockId: 'b1', state: qs({ a: true, b: false }, { b: true }) }, { contentBlockId: 'b2', state: qs({ c: true }) }]
    expect(await checkCoachReadyPass('u1')).toBe(false)
    expect(st.writes).toEqual([])
  })
  it('a quiz not started yet: not passed', async () => {
    st.progress = [{ contentBlockId: 'b1', state: qs({ a: true, b: true }) }]
    expect(await checkCoachReadyPass('u1')).toBe(false)
  })
  it('no course chosen, a draft, or not for coaches: nothing happens', async () => {
    st.progress = [{ contentBlockId: 'b1', state: qs({ a: true, b: true }) }, { contentBlockId: 'b2', state: qs({ c: true }) }]
    st.settings = null
    expect(await checkCoachReadyPass('u1')).toBe(false)
    st.settings = { courseId: 'cr' }; st.course = { ...st.course!, status: 'DRAFT' }
    expect(await checkCoachReadyPass('u1')).toBe(false)
    st.course = { ...st.course!, status: 'PUBLISHED', allowedRoles: ['AMBASSADOR'] }
    expect(await checkCoachReadyPass('u1')).toBe(false)
    expect(st.writes).toEqual([])
  })
})

describe('coachReadyRetry: finished every quiz but not passed', () => {
  const done = new Date()
  it('counts the questions left and points at the first one', async () => {
    st.progress = [{ contentBlockId: 'b1', state: qs({ a: true, b: true }), finishedAt: done }, { contentBlockId: 'b2', state: qs({ c: false }, { c: true }), finishedAt: done }]
    expect(await coachReadyRetry('u1', 'cr')).toEqual({ count: 1, lessonId: 'l2' })
    st.progress = [{ contentBlockId: 'b1', state: qs({ a: false, b: false }), finishedAt: done }, { contentBlockId: 'b2', state: qs({ c: false }), finishedAt: done }]
    expect(await coachReadyRetry('u1', 'cr')).toEqual({ count: 3, lessonId: 'l1' })
  })
  it('a quiz not finished yet: no retry line (they just carry on)', async () => {
    st.progress = [{ contentBlockId: 'b1', state: qs({ a: true, b: false }), finishedAt: done }]
    expect(await coachReadyRetry('u1', 'cr')).toBeNull()
  })
  it('everything right: null', async () => {
    st.progress = [{ contentBlockId: 'b1', state: qs({ a: true, b: true }), finishedAt: done }, { contentBlockId: 'b2', state: qs({ c: true }), finishedAt: done }]
    expect(await coachReadyRetry('u1', 'cr')).toBeNull()
  })
})

describe('coachPathLinkWanted: the sidebar "Coach path" link', () => {
  const d = new Date()
  it('shown until Ready', async () => {
    expect(await coachPathLinkWanted('coach1')).toBe(true)
    st.pathRow = { readyAt: null, bgStatus: 'CLEAR', coachReadyPassedAt: null }
    expect(await coachPathLinkWanted('coach1')).toBe(true)
  })
  it('Ready by override, Coach Ready open and not passed: still shown', async () => {
    st.pathRow = { readyAt: d, bgStatus: 'CLEAR', coachReadyPassedAt: null }
    expect(await coachPathLinkWanted('coach1')).toBe(true)
  })
  it('Ready and passed, or Ready with no open course: hidden', async () => {
    st.pathRow = { readyAt: d, bgStatus: 'CLEAR', coachReadyPassedAt: d }
    expect(await coachPathLinkWanted('coach1')).toBe(false)
    st.pathRow = { readyAt: d, bgStatus: 'CLEAR', coachReadyPassedAt: null }
    st.course = { ...st.course!, status: 'DRAFT' }
    expect(await coachPathLinkWanted('coach1')).toBe(false)
  })
})
