import { beforeEach, describe, expect, it, vi } from 'vitest'

// After-meeting check-in (Release 3): who may answer, when, the second-adult question, admin notices, Mark handled.
const { db, st, session, mail } = vi.hoisted(() => {
  const session = { value: { user: { id: 'u-coach', role: 'COACH', isImpersonating: false } } as unknown }
  const mail: { to: string; subject: string; html: string }[] = []
  const st = {
    session: null as Record<string, unknown> | null,
    members: [] as { ambassador: Record<string, unknown> }[],
    rows: [] as Record<string, unknown>[],
    notices: [] as Record<string, unknown>[],
    audits: [] as Record<string, unknown>[],
    start: new Date('2026-01-01T00:00:00Z') as Date | null,
    admins: [{ id: 'admin1', email: 'a1@example.com' }, { id: 'admin2', email: 'a2@example.com' }],
  }
  const db: Record<string, unknown> = {
    groupSession: { findUnique: vi.fn(async () => st.session) },
    ambassadorGroupMember: { findMany: vi.fn(async () => st.members) },
    meetingCheckIn: {
      create: vi.fn(async (a: { data: Record<string, unknown> }) => {
        if (st.rows.some((r) => r.sessionId === a.data.sessionId && r.userId === a.data.userId)) throw Object.assign(new Error('dup'), { code: 'P2002' })
        const row = { id: `ci${st.rows.length + 1}`, handledAt: null, ...a.data }
        st.rows.push(row)
        return row
      }),
      updateMany: vi.fn(async (a: { where: { id: string }; data: Record<string, unknown> }) => {
        const r = st.rows.find((x) => x.id === a.where.id && x.answer === 'NEED_HELP' && x.handledAt === null)
        if (!r) return { count: 0 }
        Object.assign(r, a.data)
        return { count: 1 }
      }),
    },
    user: {
      findUnique: vi.fn(async () => ({ email: 'casey@example.com', coachProfile: { firstName: 'Casey', lastName: 'Coach' } })),
      findMany: vi.fn(async () => st.admins),
    },
    adminNotification: { createMany: vi.fn(async (a: { data: Record<string, unknown>[] }) => { st.notices.push(...a.data) }) },
    auditLog: {
      create: vi.fn(async (a: { data: Record<string, unknown> }) => { st.audits.push(a.data); if (a.data.action === 'MEETING_CHECK_INS_START') st.start = new Date() }),
      findFirst: vi.fn(async (a: { where: { action: string } }) => (a.where.action === 'MEETING_CHECK_INS_START' && st.start ? { createdAt: st.start } : null)),
    },
    ambassadorGroup: { updateMany: vi.fn(async () => ({ count: 1 })) },
  }
  return { db, st, session, mail }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => session.value) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async (m: { to: string; subject: string; html: string }) => { mail.push(m); return { sent: true } }) }))
vi.mock('@/lib/get-involved/emails/footer-settings', () => ({ primeEmailFooter: vi.fn(async () => {}) }))

import { answerCheckIn, markCheckInHandled } from './meeting-check-in'
import { CHECK_IN_ALREADY, CHECK_IN_CLOSED, CHECK_IN_NEEDS_SECOND_ADULT, VIEWING_AS_READ_ONLY, checkInOpen } from '@/lib/groups/check-in'

const HOUR = 3600_000
const minor = { ambassador: { dateOfBirth: new Date('2012-01-01'), parentUserId: null, parentFirstName: null, parentLastName: null, parentEmail: null, parentPhone: null } }
const adult = { ambassador: { dateOfBirth: new Date('1990-01-01'), parentUserId: null, parentFirstName: null, parentLastName: null, parentEmail: null, parentPhone: null } }
const as = (id: string, role = 'COACH', isImpersonating = false) => { session.value = { user: { id, role, isImpersonating } } }

beforeEach(() => {
  as('u-coach')
  st.rows.length = 0; st.notices.length = 0; st.audits.length = 0; mail.length = 0
  st.start = new Date('2026-01-01T00:00:00Z')
  st.admins = [{ id: 'admin1', email: 'a1@example.com' }, { id: 'admin2', email: 'a2@example.com' }]
  delete (globalThis as { __ntCheckInsFrom?: Date }).__ntCheckInsFrom
  st.members = [adult]
  st.session = {
    id: 's1', startsAt: new Date(Date.now() - 2 * HOUR), endsAt: new Date(Date.now() - HOUR), cancelled: false,
    group: { id: 'g1', name: 'Tuesday Leaders', timezone: 'America/New_York', isActive: true, createdAt: new Date('2026-02-01T00:00:00Z'), secondAdultUserId: 'u-second', secondAdultSince: new Date(Date.now() - 30 * 24 * HOUR), coach: { userId: 'u-coach' } },
  }
})

describe('answering', () => {
  it('the coach answers once; a second try is refused; Great tells nobody', async () => {
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toMatchObject({ ok: true, message: expect.stringMatching(/Glad/) })
    expect(st.rows[0]).toMatchObject({ asRole: 'COACH', answer: 'GREAT', secondAdultThere: null, groupId: 'g1' })
    expect(await answerCheckIn({ sessionId: 's1', answer: 'OKAY', secondAdultThere: null })).toEqual({ ok: false, error: CHECK_IN_ALREADY })
    expect(st.notices).toHaveLength(0)
    expect(mail).toHaveLength(0)
  })
  it('the second adult answers separately, as SECOND_ADULT', async () => {
    await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })
    as('u-second')
    expect(await answerCheckIn({ sessionId: 's1', answer: 'OKAY', secondAdultThere: null })).toMatchObject({ ok: true })
    expect(st.rows.map((r) => [r.userId, r.asRole])).toEqual([['u-coach', 'COACH'], ['u-second', 'SECOND_ADULT']])
  })
  it('anyone else, a meeting not ended, cancelled, or over 7 days ago: closed', async () => {
    as('u-other')
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toEqual({ ok: false, error: CHECK_IN_CLOSED })
    as('u-coach')
    st.session!.endsAt = new Date(Date.now() + HOUR)
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toEqual({ ok: false, error: CHECK_IN_CLOSED })
    st.session!.endsAt = new Date(Date.now() - 8 * 24 * HOUR)
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toEqual({ ok: false, error: CHECK_IN_CLOSED })
    st.session!.endsAt = new Date(Date.now() - HOUR); st.session!.cancelled = true
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toEqual({ ok: false, error: CHECK_IN_CLOSED })
    expect(st.rows).toHaveLength(0)
  })
  it('viewing as someone is read only', async () => {
    as('u-coach', 'COACH', true)
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toEqual({ ok: false, error: VIEWING_AS_READ_ONLY })
    expect(st.rows).toHaveLength(0)
  })
  it('with someone under 18, the second-adult question must be answered; without, it is never stored', async () => {
    st.members = [adult, minor]
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toEqual({ ok: false, error: CHECK_IN_NEEDS_SECOND_ADULT })
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: true })).toMatchObject({ ok: true })
    expect(st.rows[0].secondAdultThere).toBe(true)
    st.members = [adult]; as('u-second')
    await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: false })
    expect(st.rows[1].secondAdultThere).toBeNull()
  })
})

describe('admins are told, with no young people named', () => {
  it('Need help: a bell to each admin and one email each', async () => {
    st.members = [minor]
    await answerCheckIn({ sessionId: 's1', answer: 'NEED_HELP', secondAdultThere: true })
    expect(st.notices).toHaveLength(2)
    expect(st.notices[0]).toMatchObject({ type: 'COACH_PATH', title: 'Asked for help after a meeting' })
    expect(String(st.notices[0].message)).toMatch(/^Casey Coach asked for help after Tuesday Leaders's meeting on /)
    expect(mail.map((m) => m.to)).toEqual(['a1@example.com', 'a2@example.com'])
    expect(mail[0].subject).toBe('A coach asked for help after a meeting')
  })
  it('second adult not there: a bell to each admin, no email', async () => {
    st.members = [minor]
    await answerCheckIn({ sessionId: 's1', answer: 'OKAY', secondAdultThere: false })
    expect(st.notices.map((n) => n.title)).toEqual(['Second adult not there', 'Second adult not there'])
    expect(String(st.notices[0].message)).toMatch(/says a second adult wasn't there the whole time/)
    expect(mail).toHaveLength(0)
  })
})

describe('Mark handled', () => {
  it('admins only, once, audited; not while viewing as someone', async () => {
    await answerCheckIn({ sessionId: 's1', answer: 'NEED_HELP', secondAdultThere: null })
    expect(await markCheckInHandled('ci1')).toEqual({ ok: false, error: 'Admins only.' })
    as('admin1', 'ADMIN', true)
    expect(await markCheckInHandled('ci1')).toEqual({ ok: false, error: VIEWING_AS_READ_ONLY })
    as('admin1', 'ADMIN')
    expect(await markCheckInHandled('ci1')).toMatchObject({ ok: true })
    expect(st.rows[0]).toMatchObject({ handledById: 'admin1' })
    expect(await markCheckInHandled('ci1')).toMatchObject({ ok: false })
    expect(st.audits).toEqual([expect.objectContaining({ action: 'MEETING_CHECK_IN_HANDLED', entityId: 'ci1' })])
  })
})

describe('checkInOpen', () => {
  it('open from the end of the meeting for 7 days', () => {
    const now = new Date('2026-12-27T12:00:00Z')
    expect(checkInOpen({ endsAt: new Date('2026-12-27T11:00:00Z'), cancelled: false }, now)).toBe(true)
    expect(checkInOpen({ endsAt: new Date('2026-12-27T13:00:00Z'), cancelled: false }, now)).toBe(false)
    expect(checkInOpen({ endsAt: new Date('2026-12-20T12:00:01Z'), cancelled: false }, now)).toBe(true)
    expect(checkInOpen({ endsAt: new Date('2026-12-20T12:00:00Z'), cancelled: false }, now)).toBe(false)
  })
})

describe('QA fixes on f0b99ea', () => {
  const grp = () => st.session!.group as Record<string, unknown>
  it('a second adult chosen after the meeting started is not asked about it (server refuses)', async () => {
    grp().secondAdultSince = new Date(Date.now() - 90 * 60_000) // chosen 30 minutes into the meeting
    as('u-second')
    expect(await answerCheckIn({ sessionId: 's1', answer: 'OKAY', secondAdultThere: false })).toEqual({ ok: false, error: CHECK_IN_CLOSED })
    expect(st.rows).toHaveLength(0)
    as('u-coach') // the coach is still asked
    expect(await answerCheckIn({ sessionId: 's1', answer: 'OKAY', secondAdultThere: null })).toMatchObject({ ok: true })
  })
  it('older groups: no secondAdultSince falls back to the last audit row, else createdAt', async () => {
    grp().secondAdultSince = null
    grp().createdAt = new Date(Date.now() - 30 * 24 * HOUR)
    as('u-second')
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toMatchObject({ ok: true })
    st.rows.length = 0
    grp().createdAt = new Date(Date.now() - 30 * 60_000) // group made after the meeting started
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toEqual({ ok: false, error: CHECK_IN_CLOSED })
  })
  it('meetings that ended before check-ins started are never asked about; the first run marks the start', async () => {
    st.start = null
    expect(await answerCheckIn({ sessionId: 's1', answer: 'GREAT', secondAdultThere: null })).toEqual({ ok: false, error: CHECK_IN_CLOSED })
    expect(st.audits.map((a) => a.action)).toContain('MEETING_CHECK_INS_START')
  })
  it('the only active admin asking for help is told too', async () => {
    st.admins = [{ id: 'u-coach', email: 'only@example.com' }]
    await answerCheckIn({ sessionId: 's1', answer: 'NEED_HELP', secondAdultThere: null })
    expect(st.notices.map((n) => n.userId)).toEqual(['u-coach'])
    expect(mail.map((m) => m.to)).toEqual(['only@example.com'])
  })
})
