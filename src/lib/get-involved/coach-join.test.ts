import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  claims: [] as Record<string, unknown>[],
  findMany: vi.fn(),
  updateMany: vi.fn(),
  sent: [] as { to: string; subject: string; html: string }[],
}))
vi.mock('@/lib/prisma', () => ({
  default: {
    prospect: {
      findMany: (...a: unknown[]) => db.findMany(...a),
      updateMany: (...a: unknown[]) => db.updateMany(...a),
    },
  },
}))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async (m: { to: string; subject: string; html: string }) => { db.sent.push(m); return { sent: true } }) }))
vi.mock('./emails/footer-settings', () => ({ primeEmailFooter: vi.fn(async () => {}) }))
vi.mock('./roles', () => ({ prospectRoleConfig: vi.fn(async () => ({ label: 'Coach', questions: [], orientationMinutes: 10 })) }))
vi.mock('@/lib/coach-fee/server', () => ({ coachFeeReminders: vi.fn(async () => 0) }))

import { runJourneyReminders } from './journey-steps'
import { coachJoinEmail, coachJoinReminderEmail } from './emails/coach-join'

const now = new Date('2026-12-30T12:00:00Z')
const coach = { id: 'p1', firstName: 'Corin', email: 'corin@example.com', ageRange: 'AGE_25_55', parentEmail: null, parentName: null, journeyRole: 'COACH', journeyToken: 'tok-123', joinLinkSentAt: new Date('2026-12-26T12:00:00Z') }

beforeEach(() => {
  db.sent.length = 0
  db.findMany.mockReset()
  db.updateMany.mockReset()
})

describe('coach join reminder (QA fix 3)', () => {
  it('asks only for coaches 3+ days after the link, not joined, not opted out, not reminded, links sent from this release on', async () => {
    db.findMany.mockResolvedValue([])
    await runJourneyReminders(now)
    const where = (db.findMany.mock.calls.map((c) => c[0]).find((q) => q.where?.joinReminderSentAt === null) as { where: Record<string, unknown> }).where
    expect(where).toMatchObject({ status: 'ORIENTATION_COMPLETED', roleTermsAcceptedAt: null, userId: null, emailOptOutAt: null, joinReminderSentAt: null })
    expect((where.joinLinkSentAt as { lte: Date }).lte.toISOString()).toBe('2026-12-27T12:00:00.000Z')
  })
  it('sends one reminder with the same link, claimed first; a second run sends nothing', async () => {
    db.findMany.mockImplementation(async (q: { where: Record<string, unknown> }) => (q.where.joinReminderSentAt === null ? [coach] : []))
    db.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 })
    const r1 = await runJourneyReminders(now)
    expect(r1.coachJoin).toBe(1)
    expect(db.sent).toHaveLength(1)
    expect(db.sent[0].to).toBe('corin@example.com')
    expect(db.sent[0].html).toContain('/journey/tok-123/join')
    expect(db.sent[0].html).toContain("This is the only reminder we'll send.")
    const claim = db.updateMany.mock.calls[0][0] as { where: Record<string, unknown>; data: Record<string, unknown> }
    expect(claim.where).toMatchObject({ id: 'p1', joinReminderSentAt: null, roleTermsAcceptedAt: null })
    expect(claim.data.joinReminderSentAt).toEqual(now)
    const r2 = await runJourneyReminders(now)
    expect(r2.coachJoin).toBe(0)
    expect(db.sent).toHaveLength(1)
  })
})

describe('coach join email wording (QA fix 4)', () => {
  it('works whether the role was chosen on the call, later, or changed on the record', () => {
    const m = coachJoinEmail({ firstName: 'Corin', roleLabel: 'Coach', url: 'https://x.example/journey/t/join' })
    expect(m.html).toContain('thank you for talking with us.')
    expect(m.html).not.toContain('conversation today')
    expect(coachJoinReminderEmail({ firstName: 'Corin', roleLabel: 'Coach', url: 'u' }).subject).toBe('Corin, your place as a Coach is waiting')
  })
})
