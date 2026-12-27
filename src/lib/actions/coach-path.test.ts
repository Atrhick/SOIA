import { beforeEach, describe, expect, it, vi } from 'vitest'

// Coach path: staff recording, Ready, the override rule and the not-clear alert.
const { db, state, session } = vi.hoisted(() => {
  const session = { value: { user: { id: 'admin1', role: 'ADMIN', isImpersonating: false } } as unknown }
  const state = { row: null as Record<string, unknown> | null, notices: [] as Record<string, unknown>[], audits: [] as Record<string, unknown>[], coachStatus: 'ONBOARDING_INCOMPLETE' }
  const blank = (coachId: string) => ({ coachId, callKeptAt: null, ref1At: null, ref2At: null, ref1Name: null, ref2Name: null, bgStatus: 'NOT_RECORDED', bgDate: null, coachReadyPassedAt: null, practiceStatus: 'NOT_YET', readyOverrideAt: null, readyOverrideReason: null, readyAt: null, approvedNoticeAt: null, finalCheckAskedAt: null })
  const matches = (where: Record<string, unknown>) => {
    if (!state.row) return false
    if ('readyAt' in where) {
      const w = where.readyAt
      if (w === null && state.row.readyAt !== null) return false
      if (w && typeof w === 'object' && state.row.readyAt === null) return false
    }
    for (const k of ['approvedNoticeAt', 'finalCheckAskedAt']) if (k in where && where[k] === null && state.row[k] !== null) return false
    return true
  }
  const db: Record<string, unknown> = {
    coachProfile: {
      updateMany: vi.fn(async (a: { where: { coachStatus?: string }; data: { coachStatus: string } }) => {
        if (a.where.coachStatus && a.where.coachStatus !== state.coachStatus) return { count: 0 }
        state.coachStatus = a.data.coachStatus
        return { count: 1 }
      }),
      // NEW_AMBASSADOR_COACH_WHERE: Ready with a CLEAR check (no fee row in these tests).
      count: vi.fn(async () => (state.row?.readyAt && state.row.bgStatus === 'CLEAR' ? 1 : 0)),
      findUnique: vi.fn(async () => ({ id: 'c1', firstName: 'Casey', lastName: 'Coach', userId: 'u-coach', ambassadors: [{ firstName: 'Robin', lastName: 'Young', dateOfBirth: null, parentEmail: 'p@example.com', parentUserId: null }] })),
    },
    coachPath: {
      upsert: vi.fn(async (a: { create: { coachId: string } }) => (state.row ??= blank(a.create.coachId))),
      update: vi.fn(async (a: { data: Record<string, unknown> }) => Object.assign(state.row!, a.data)),
      updateMany: vi.fn(async (a: { where: Record<string, unknown>; data: Record<string, unknown> }) => (matches(a.where) ? (Object.assign(state.row!, a.data), { count: 1 }) : { count: 0 })),
      findUnique: vi.fn(async () => state.row),
    },
    discoveryCall: { count: vi.fn(async () => 1) },
    prospectPayment: { updateMany: vi.fn(async () => ({ count: 0 })) },
    user: { findMany: vi.fn(async () => [{ id: 'admin1' }, { id: 'admin2' }]) },
    adminNotification: { createMany: vi.fn(async (a: { data: Record<string, unknown>[] }) => { state.notices.push(...a.data) }) },
    auditLog: { create: vi.fn(async (a: { data: Record<string, unknown> }) => { state.audits.push(a.data) }) },
  }
  return { db, state, session }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => session.value) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const sent = vi.hoisted(() => ({ approved: [] as [string, boolean][], finalCheck: [] as string[] }))
vi.mock('@/lib/coach-path/approved-notice', () => ({
  sendApprovedNotice: vi.fn(async (id: string, override: boolean) => { sent.approved.push([id, override]) }),
  askAdminsForFinalCheck: vi.fn(async (id: string) => { sent.finalCheck.push(id) }),
}))

import { recordBackgroundCheck, recordCallKept, recordPracticeNight, recordReference, setReadyOverride } from './coach-path'
import { coachMayTakeNewAmbassadors } from '@/lib/coach-path/server'

const DATE = '2026-12-20'
beforeEach(() => {
  state.row = null; state.notices.length = 0; state.audits.length = 0; state.coachStatus = 'ONBOARDING_INCOMPLETE'
  sent.approved.length = 0; sent.finalCheck.length = 0
  session.value = { user: { id: 'admin1', role: 'ADMIN', isImpersonating: false } }
})

async function allSteps() {
  await recordCallKept('c1', { date: DATE })
  await recordReference('c1', { slot: 1, name: 'Ref One' })
  await recordReference('c1', { slot: 2, name: 'Ref Two' })
  await recordBackgroundCheck('c1', { status: 'CLEAR', date: DATE })
  state.row!.coachReadyPassedAt = new Date() // release 2 sets this from the course
  return recordPracticeNight('c1', { status: 'DONE' })
}

describe('who can record', () => {
  it('admins only, never coaches, never while viewing as someone', async () => {
    session.value = { user: { id: 'u-coach', role: 'COACH' } }
    expect(await recordPracticeNight('c1', { status: 'DONE' })).toMatchObject({ ok: false })
    session.value = { user: { id: 'admin1', role: 'ADMIN', isImpersonating: true } }
    expect(await recordBackgroundCheck('c1', { status: 'CLEAR', date: DATE })).toMatchObject({ ok: false, error: expect.stringMatching(/Switch back/) })
    expect(state.row).toBeNull()
  })
})

describe('Ready', () => {
  it('only after every step with a CLEAR check; audit row for each', async () => {
    expect(await coachMayTakeNewAmbassadors('c1')).toBe(false)
    const r = await allSteps()
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/now Ready/) })
    expect(await coachMayTakeNewAmbassadors('c1')).toBe(true)
    expect(state.audits.map((a) => a.action)).toEqual(['COACH_PATH_CALL', 'COACH_PATH_REFERENCE', 'COACH_PATH_REFERENCE', 'COACH_PATH_BACKGROUND', 'COACH_PATH_PRACTICE'])
  })
  it('PENDING blocks Ready', async () => {
    await allSteps()
    await recordBackgroundCheck('c1', { status: 'PENDING', date: null })
    expect(await coachMayTakeNewAmbassadors('c1')).toBe(false)
  })
  it('NOT_CLEAR after Ready: Ready goes at once and every admin is told, with the young people listed', async () => {
    await allSteps()
    const r = await recordBackgroundCheck('c1', { status: 'NOT_CLEAR', date: DATE })
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/no longer Ready/) })
    expect(await coachMayTakeNewAmbassadors('c1')).toBe(false)
    expect(state.notices).toHaveLength(2)
    expect(String(state.notices[0].message)).toMatch(/Robin Young \(under 18\)/)
    expect(String(state.notices[0].message)).toMatch(/1 upcoming call/)
    expect(state.notices[0].type).toBe('COACH_PATH')
  })
  it('a clear or not-clear result needs its date', async () => {
    expect(await recordBackgroundCheck('c1', { status: 'CLEAR', date: null })).toMatchObject({ ok: false, error: expect.stringMatching(/date/) })
  })
})

describe('old coach status (QA B1)', () => {
  it('becoming Ready sets ACTIVE_COACH, so /coach stops sending them to the checklist', async () => {
    await recordBackgroundCheck('c1', { status: 'CLEAR', date: DATE })
    expect(state.coachStatus).toBe('ONBOARDING_INCOMPLETE') // CLEAR alone is not Ready
    await allSteps()
    expect(state.coachStatus).toBe('ACTIVE_COACH')
  })
  it('Ready by override sets it too', async () => {
    await recordBackgroundCheck('c1', { status: 'CLEAR', date: DATE })
    await setReadyOverride('c1', { on: true, reason: 'Long-time volunteer, checked by Pervis' })
    expect(state.coachStatus).toBe('ACTIVE_COACH')
  })
  it('losing Ready leaves the status alone; the Ready check does the blocking', async () => {
    await allSteps()
    await recordBackgroundCheck('c1', { status: 'NOT_CLEAR', date: DATE })
    expect(await coachMayTakeNewAmbassadors('c1')).toBe(false)
    expect(state.coachStatus).toBe('ACTIVE_COACH')
  })
})

describe('override', () => {
  it('refused without a CLEAR check, and without a reason', async () => {
    expect(await setReadyOverride('c1', { on: true, reason: 'We know them well, long-time volunteer' })).toMatchObject({ ok: false, error: expect.stringMatching(/clear background check/) })
    await recordBackgroundCheck('c1', { status: 'CLEAR', date: DATE })
    expect(await setReadyOverride('c1', { on: true, reason: 'short' })).toMatchObject({ ok: false })
    expect(await coachMayTakeNewAmbassadors('c1')).toBe(false)
  })
  it('with CLEAR and a reason: Ready; a later NOT_CLEAR still takes it away', async () => {
    await recordBackgroundCheck('c1', { status: 'CLEAR', date: DATE })
    expect(await setReadyOverride('c1', { on: true, reason: 'Long-time volunteer, checked by Pervis' })).toMatchObject({ ok: true })
    expect(await coachMayTakeNewAmbassadors('c1')).toBe(true)
    await recordBackgroundCheck('c1', { status: 'NOT_CLEAR', date: DATE })
    expect(await coachMayTakeNewAmbassadors('c1')).toBe(false)
    expect(state.row!.readyOverrideAt).toBeNull()
    // a later CLEAR does not bring the override back
    await recordBackgroundCheck('c1', { status: 'CLEAR', date: DATE })
    expect(await coachMayTakeNewAmbassadors('c1')).toBe(false)
  })
})

describe('approved notice and the final check bell (QA 2026-12-27)', () => {
  async function threeStepsNoCheck() {
    await recordCallKept('c1', { date: DATE })
    await recordReference('c1', { slot: 1, name: 'Ref One' })
    await recordReference('c1', { slot: 2, name: 'Ref Two' })
    state.row!.coachReadyPassedAt = new Date()
    return recordPracticeNight('c1', { status: 'DONE' })
  }
  it('three steps, no check: admins get one bell; doing a step again never repeats it', async () => {
    await threeStepsNoCheck()
    expect(sent.finalCheck).toEqual(['c1'])
    await recordPracticeNight('c1', { status: 'SECOND_TRY' })
    await recordPracticeNight('c1', { status: 'DONE' })
    expect(sent.finalCheck).toEqual(['c1'])
    expect(sent.approved).toEqual([])
  })
  it('no bell when the check is already PENDING or CLEAR before the third step', async () => {
    await recordBackgroundCheck('c1', { status: 'PENDING', date: null })
    await threeStepsNoCheck()
    expect(sent.finalCheck).toEqual([])
  })
  it('first Ready: one approved notice; losing and regaining Ready never sends again', async () => {
    await threeStepsNoCheck()
    await recordBackgroundCheck('c1', { status: 'CLEAR', date: DATE })
    expect(sent.approved).toEqual([['c1', false]])
    await recordPracticeNight('c1', { status: 'SECOND_TRY' })
    await recordPracticeNight('c1', { status: 'DONE' })
    expect(state.row!.readyAt).not.toBeNull()
    expect(sent.approved).toHaveLength(1)
  })
  it('Ready by override: the notice says so (no claim that all three steps are done)', async () => {
    await recordBackgroundCheck('c1', { status: 'CLEAR', date: DATE })
    await setReadyOverride('c1', { on: true, reason: 'Long-time volunteer, checked by Pervis' })
    expect(sent.approved).toEqual([['c1', true]])
  })
  it('a coach already Ready when this ships never gets it, even after losing and regaining Ready', async () => {
    await threeStepsNoCheck()
    state.row!.bgStatus = 'CLEAR'
    state.row!.readyAt = new Date('2026-12-01T00:00:00Z') // Ready before the notice existed
    state.row!.approvedNoticeAt = null
    sent.finalCheck.length = 0
    await recordPracticeNight('c1', { status: 'SECOND_TRY' })
    expect(state.row!.approvedNoticeAt).toEqual(new Date('2026-12-01T00:00:00Z'))
    await recordPracticeNight('c1', { status: 'DONE' })
    expect(sent.approved).toEqual([])
  })
})
