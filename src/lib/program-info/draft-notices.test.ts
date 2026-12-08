import { describe, it, expect, vi } from 'vitest'
vi.mock('@/lib/prisma', () => ({ default: {}, withPushTag: vi.fn() }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn() }))
import { DRAFT_NUDGE_AFTER_MS, DRAFT_SETTLE_MS, claimDraftNotice, daysReady, planDraftNotices, type DraftCandidate, type DraftClaimDb } from './draft-notices'

// 16:00 UTC on 3 Dec = 10:00 Central (inside 9-19); 03:00 UTC = 21:00 Central (outside)
const NOW = new Date('2026-12-03T16:00:00Z')
const NIGHT = new Date('2026-12-04T03:00:00Z')
const ago = (ms: number, from = NOW) => new Date(from.getTime() - ms)
const cand = (over: Partial<DraftCandidate> = {}): DraftCandidate => ({ pageId: 'p1', versionId: 'v1', draftUpdatedAt: ago(DRAFT_SETTLE_MS + 1), readyNoticeAt: null, waitingNoticeAt: null, ...over })

describe('planDraftNotices', () => {
  it('tells admins once a draft has settled, not while it is being edited', () => {
    expect(planDraftNotices([cand()], NOW).ready).toHaveLength(1)
    expect(planDraftNotices([cand({ draftUpdatedAt: ago(5 * 60_000) })], NOW).ready).toHaveLength(0)
  })
  it('never repeats the ready notice; nudges once after 2 days', () => {
    const told = cand({ readyNoticeAt: ago(DRAFT_NUDGE_AFTER_MS - 60_000) })
    expect(planDraftNotices([told], NOW)).toEqual({ ready: [], waiting: [] })
    const late = cand({ readyNoticeAt: ago(DRAFT_NUDGE_AFTER_MS) })
    expect(planDraftNotices([late], NOW).waiting).toHaveLength(1)
    expect(planDraftNotices([{ ...late, waitingNoticeAt: ago(1000) }], NOW)).toEqual({ ready: [], waiting: [] })
  })
  it('sends nothing outside 9:00-19:00 Central', () => {
    expect(planDraftNotices([cand({ draftUpdatedAt: ago(DRAFT_SETTLE_MS + 1, NIGHT) })], NIGHT)).toEqual({ ready: [], waiting: [] })
  })
  it('counts whole days, at least 1', () => {
    expect(daysReady(ago(2 * 86400_000 + 3600_000), NOW)).toBe(2)
    expect(daysReady(ago(60_000), NOW)).toBe(1)
  })
})

describe('claimDraftNotice', () => {
  function fakeDb() {
    const rows: { programId: string; kind: string; detail: { versionId: string; notice: string } }[] = []
    const db: DraftClaimDb = {
      $executeRaw: async () => 1,
      programPageEvent: {
        findFirst: async ({ where }) => {
          const and = (where.AND as { detail: { equals: string } }[])
          const r = rows.find((x) => x.programId === where.programId && x.kind === where.kind && x.detail.versionId === and[0].detail.equals && x.detail.notice === and[1].detail.equals)
          return r ? { id: 'e' } : null
        },
        create: async ({ data }) => { rows.push(data as never); return data },
      },
    }
    return { db, rows }
  }
  it('wins once per version and notice', async () => {
    const { db, rows } = fakeDb()
    expect(await claimDraftNotice(db, 'p1', 'v1', 'ready')).toBe(true)
    expect(await claimDraftNotice(db, 'p1', 'v1', 'ready')).toBe(false)
    expect(await claimDraftNotice(db, 'p1', 'v1', 'waiting')).toBe(true)
    expect(await claimDraftNotice(db, 'p1', 'v2', 'ready')).toBe(true)
    expect(rows).toHaveLength(3)
  })
})
