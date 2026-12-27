import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_ROLE_CONFIGS } from './core'

const moves = vi.hoisted(() => [] as { from: string; to: string; data: Record<string, unknown> }[])
vi.mock('@/lib/prisma', () => ({ default: {} }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn() }))
vi.mock('./roles', () => ({
  getRoleConfig: vi.fn(async (role: string) => ({ ...DEFAULT_ROLE_CONFIGS[role as keyof typeof DEFAULT_ROLE_CONFIGS], active: true, ageRanges: ['AGE_25_55'] })),
  prospectRoleConfig: vi.fn(),
}))
vi.mock('./server', () => ({
  StatusConflictError: class extends Error {},
  emailInviter: vi.fn(),
  newToken: () => 'tok',
  transitionStatus: vi.fn(async (_tx: unknown, _id: string, from: string, to: string, _by: string, _note: string, opts: { data?: Record<string, unknown> }) => { moves.push({ from, to, data: opts?.data ?? {} }); return true }),
}))

import { chooseRole } from './journey'

const tx = {
  prospect: {
    findUnique: vi.fn(async () => ({ status: 'DISCOVERY_COMPLETED', ageRange: 'AGE_25_55', roleTermsAcceptedAt: null })),
    update: vi.fn(async () => ({})),
    updateMany: vi.fn(async () => ({ count: 1 })),
  },
} as never

beforeEach(() => { moves.length = 0 })

describe('chooseRole for coach roles (coach path, Release 2)', () => {
  it('goes straight to Join and stores the answers the host typed', async () => {
    const r = await chooseRole(tx, 'p1', 'COACH', 'host1', ['Yes, very', 'Every day', 'Ready'])
    expect(r).toMatchObject({ ok: true, status: 'ORIENTATION_COMPLETED' })
    expect(moves[0].to).toBe('ORIENTATION_COMPLETED')
    const answers = moves[0].data.assessmentAnswers as { question: string; answer: string }[]
    expect(answers.map((a) => a.answer)).toEqual(['Yes, very', 'Every day', 'Ready'])
    expect(answers.every((a) => typeof a.question === 'string' && a.question.length > 0)).toBe(true)
    expect(moves[0].data.assessmentSubmittedAt).toBeInstanceOf(Date)
    expect(moves[0].data.assessmentSentAt).toBeNull()
  })
  it('a role change on the record without answers still goes to Join, with nothing stored', async () => {
    const r = await chooseRole(tx, 'p1', 'COACH_SERVICE_PROVIDER', 'admin1')
    expect(r).toMatchObject({ ok: true, status: 'ORIENTATION_COMPLETED' })
    expect(moves[0].data.assessmentSubmittedAt).toBeNull()
  })
  it('other roles keep the assessment email; typed answers are ignored', async () => {
    const r = await chooseRole(tx, 'p1', 'SERVICE_PROVIDER', 'host1', ['x', 'y', 'z'])
    expect(r).toMatchObject({ ok: true, status: 'ASSESSMENT_PENDING' })
    expect(moves[0].data.assessmentSubmittedAt).toBeNull()
  })
})

describe('placeholder coach questions (QA fix 5)', () => {
  it('stores answers only for the questions that were asked', async () => {
    const { getRoleConfig } = await import('./roles')
    vi.mocked(getRoleConfig).mockResolvedValueOnce({ ...DEFAULT_ROLE_CONFIGS.COACH, active: true, ageRanges: ['AGE_25_55'], questions: [
      { text: '[Coach question 1: being rewritten]', type: 'SHORT_TEXT', choices: [] }, { text: 'Why coach?', type: 'SHORT_TEXT', choices: [] }, { text: '[Q3]', type: 'SHORT_TEXT', choices: [] },
    ] } as never)
    await chooseRole(tx, 'p1', 'COACH', 'host1', ['Because'])
    expect(moves[0].data.assessmentAnswers).toEqual([{ question: 'Why coach?', type: 'SHORT_TEXT', answer: 'Because' }])
  })
  it('none written: nothing stored, still straight to Join', async () => {
    const { getRoleConfig } = await import('./roles')
    vi.mocked(getRoleConfig).mockResolvedValueOnce({ ...DEFAULT_ROLE_CONFIGS.COACH, active: true, ageRanges: ['AGE_25_55'], questions: [{ text: '[Q1]', type: 'SHORT_TEXT', choices: [] }] } as never)
    const r = await chooseRole(tx, 'p1', 'COACH', 'host1', [])
    expect(r).toMatchObject({ ok: true, status: 'ORIENTATION_COMPLETED' })
    expect(moves[0].data.assessmentSubmittedAt).toBeNull()
    expect(moves[0].data.joinLinkSentAt).toBeNull()
  })
})

describe('one join reminder per person, ever (QA)', () => {
  it('a role change never clears joinReminderSentAt', async () => {
    await chooseRole(tx, 'p1', 'COACH', 'host1', [])
    expect('joinReminderSentAt' in moves[0].data).toBe(false)
  })
})
