/**
 * Practice nights, server side (QA 2026-12-30 fixes 1-5), against a small in-memory database whose transactions
 * roll back on an error. Fix 1: the host email lists the coaches. Fix 2: a refused save saves nothing. Fix 3: moving
 * a coach sends one email. Fix 4: a result can be changed. Fix 5: the reminder with no working host.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const { state, db, mailbox } = vi.hoisted(() => {
  const state = {
    users: [] as Row[], coaches: [] as Row[], paths: [] as Row[], nights: [] as Row[], invites: [] as Row[],
    audits: [] as Row[], bells: [] as Row[], candidates: new Map<string, Row>(), names: new Map<string, string>(), seq: 0,
    failInviteFor: null as string | null,
  }
  const mailbox: { to: string; subject: string; html: string; invitesAtSend: number }[] = []
  const id = () => `id${++state.seq}`
  const cmp = (v: any, c: any): boolean => {
    if (c === null) return v == null
    if (c instanceof Date) return v instanceof Date && v.getTime() === c.getTime()
    if (typeof c === 'object') {
      if ('in' in c && !c.in.includes(v)) return false
      if ('not' in c && (c.not === null ? v == null : v === c.not)) return false
      if ('gt' in c && !(v > c.gt)) return false
      if ('gte' in c && !(v >= c.gte)) return false
      if ('lte' in c && !(v <= c.lte)) return false
      if ('startsWith' in c && !String(v).startsWith(c.startsWith)) return false
      return true
    }
    return v === c
  }
  const nightOf = (i: Row) => state.nights.find((n) => n.id === i.nightId)
  const match = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([k, c]) => {
    if (k === 'night') return match(nightOf(row)!, c)
    if (k === 'OR') return (c as Row[]).some((w) => match(row, w))
    if (k === 'nightId_coachUserId') return row.nightId === c.nightId && row.coachUserId === c.coachUserId
    return cmp(row[k], c)
  })
  const apply = (row: Row, data: Row) => { for (const [k, v] of Object.entries(data)) row[k] = v && typeof v === 'object' && 'increment' in v ? row[k] + v.increment : v; row.updatedAt = new Date(row.updatedAt.getTime() + 1) }
  const withNight = (i: Row | undefined) => (i ? { ...i, night: { ...nightOf(i)! } } : null)
  const coachRow = (c: Row) => ({ ...c, user: { status: state.users.find((u) => u.id === c.userId)?.status ?? 'ACTIVE' }, coachPath: state.paths.find((p) => p.coachId === c.id) ?? null })
  const db: Row = {
    user: {
      findUnique: async ({ where }: Row) => state.users.find((u) => u.id === where.id) ?? null,
      findMany: async ({ where }: Row) => state.users.filter((u) => match(u, where)),
    },
    discoveryHost: { findUnique: async () => null },
    coachProfile: {
      findMany: async ({ where }: Row) => state.coaches.filter((c) => match(c, where)).map(coachRow),
      findUnique: async ({ where }: Row) => { const c = state.coaches.find((x) => x.userId === where.userId); return c ? coachRow(c) : null },
    },
    coachPath: { upsert: async ({ where, update }: Row) => { const p = state.paths.find((x) => x.coachId === where.coachId)!; Object.assign(p, update); return p } },
    practiceNight: {
      create: async ({ data }: Row) => { const n = { id: id(), minutes: 60, timeZone: 'America/Chicago', cancelledAt: null, reminderSentAt: null, calendarSequence: 0, createdAt: new Date(), updatedAt: new Date(), hostUserId: null, ...data }; state.nights.push(n); return { ...n } },
      findUnique: async ({ where, include }: Row) => { const n = state.nights.find((x) => x.id === where.id); if (!n) return null; return include?.invites ? { ...n, invites: state.invites.filter((i) => i.nightId === n.id && match(i, include.invites.where)) } : { ...n } },
      findMany: async ({ where }: Row) => state.nights.filter((n) => match(n, where)).map((n) => ({ ...n })),
      updateMany: async ({ where, data }: Row) => { const rows = state.nights.filter((n) => match(n, where)); rows.forEach((r) => apply(r, data)); return { count: rows.length } },
    },
    practiceNightInvite: {
      create: async ({ data }: Row) => { if (state.failInviteFor === data.coachUserId) throw new Error('db down'); const i = { id: id(), result: null, resultAt: null, resultById: null, cantMakeItAt: null, createdAt: new Date(), ...data }; state.invites.push(i); return i },
      findUnique: async ({ where, include }: Row) => { const i = state.invites.find((x) => match(x, where)); return include?.night ? withNight(i) : i ?? null },
      findFirst: async ({ where }: Row) => state.invites.find((x) => match(x, where)) ?? null,
      findMany: async ({ where }: Row) => state.invites.filter((x) => match(x, where)).map(withNight),
      deleteMany: async ({ where }: Row) => { const before = state.invites.length; state.invites = state.invites.filter((x) => !match(x, where)); return { count: before - state.invites.length } },
      update: async ({ where, data }: Row) => { const i = state.invites.find((x) => x.id === where.id)!; Object.assign(i, data); return i },
      updateMany: async ({ where, data }: Row) => { const rows = state.invites.filter((x) => match(x, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length } },
    },
    auditLog: { create: async ({ data }: Row) => { state.audits.push(data); return data } },
    adminNotification: {
      create: async ({ data }: Row) => { state.bells.push(data); return data },
      createMany: async ({ data }: Row) => { state.bells.push(...data); return { count: data.length } },
    },
  }
  const TABLES = ['nights', 'invites', 'audits', 'bells', 'paths'] as const
  db.$transaction = async (fn: (tx: unknown) => unknown) => {
    const snap = Object.fromEntries(TABLES.map((t) => [t, structuredClone(state[t])]))
    try { return await fn(db) } catch (e) { for (const t of TABLES) (state as Row)[t] = snap[t]; throw e }
  }
  return { state, db, mailbox }
})

vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async (m: { to: string; subject: string; html: string }) => { mailbox.push({ ...m, invitesAtSend: state.invites.length }); return { sent: true } }) }))
vi.mock('@/lib/push', () => ({ sendPushToUser: vi.fn(async () => 1) }))
vi.mock('./server', () => ({ refreshCoachReady: vi.fn(async () => 'SAME') }))
vi.mock('@/lib/groups/second-adult-server', () => ({
  loadCandidate: async (userId: string) => state.candidates.get(userId) ?? null,
  adultName: async (userId: string | null) => (userId ? state.names.get(userId) ?? null : null),
  eligibleSecondAdults: async () => [],
}))

import { NEEDS_HOST_TITLE, addCoaches, cancelNight, createNight, markResult, PracticeError, runPracticeNightReminders } from './practice-nights-server'
import { READY_NEEDS_ADMIN } from './practice-nights'

const now = new Date('2027-01-10T15:00:00Z')
const at = (days: number) => new Date(now.getTime() + days * 86400_000)
const base = { minutes: 90, timeZone: 'America/Chicago', place: 'zoom.us/j/123456' }

function person(userId: string, name: string, role: 'ADMIN' | 'COACH', opts: { ready?: boolean; paused?: boolean; course?: boolean } = {}) {
  state.users.push({ id: userId, email: `${userId}@example.com`, status: 'ACTIVE', role })
  state.names.set(userId, name)
  state.candidates.set(userId, { userId, active: true, isAdmin: role === 'ADMIN', readyCoach: role === 'COACH' && !!opts.ready && !opts.paused, notClear: false })
  if (role === 'COACH') {
    const [firstName, lastName] = name.split(' ')
    state.coaches.push({ id: `cp-${userId}`, userId, firstName, lastName })
    state.paths.push({ coachId: `cp-${userId}`, practiceStatus: 'NOT_YET', readyAt: opts.ready ? now : null, bgStatus: opts.ready ? 'CLEAR' : 'NOT_RECORDED', pausedAt: opts.paused ? now : null, coachReadyPassedAt: opts.course ? now : null })
  }
}
const pause = (userId: string) => {
  state.paths.find((p) => p.coachId === `cp-${userId}`)!.pausedAt = now
  const c = state.candidates.get(userId)!; c.readyCoach = false
}

beforeEach(() => {
  Object.assign(state, { users: [], coaches: [], paths: [], nights: [], invites: [], audits: [], bells: [], seq: 0, failInviteFor: null })
  state.candidates.clear(); state.names.clear(); mailbox.length = 0
  person('admin', 'Ada Admin', 'ADMIN')
  person('host', 'Harper Host', 'COACH', { ready: true })
  person('avery', 'Avery Coach', 'COACH', { course: true })
  person('blake', 'Blake Coach', 'COACH')
})

describe('1. the host email is sent after the coaches are added', () => {
  it('lists the coaches coming, and was sent once both invites existed', async () => {
    await createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, ['avery', 'blake'], 'admin', now)
    const hostMail = mailbox.find((m) => m.to === 'host@example.com')!
    expect(hostMail.subject).toMatch(/hosting a practice night/)
    expect(hostMail.invitesAtSend).toBe(2)
    expect(hostMail.html).toContain('Avery Coach, Blake Coach')
    expect(hostMail.html).not.toContain('Nobody has been added')
    expect(mailbox.filter((m) => /invited/.test(m.subject)).map((m) => m.to).sort()).toEqual(['avery@example.com', 'blake@example.com'])
  })
  it('with nobody added it points to the page and promises nothing', async () => {
    await createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, [], 'admin', now)
    const html = mailbox.find((m) => m.to === 'host@example.com')!.html
    expect(html).toContain('Your practice night page shows who’s coming.')
    expect(html).not.toMatch(/We’ll tell you/)
  })
  it('adds https:// to a typed web address (fix 7)', async () => {
    const n = await createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, [], 'admin', now)
    expect(n.place).toBe('https://zoom.us/j/123456')
  })
})

describe('2. a refused save saves nothing', () => {
  it('a coach paused after the form opened: no night, no invites, no audit, no email; trying again makes one night', async () => {
    pause('blake')
    await expect(createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, ['avery', 'blake'], 'admin', now)).rejects.toThrow(/Blake Coach: They can’t be invited right now/)
    expect(state.nights).toHaveLength(0)
    expect(state.invites).toHaveLength(0)
    expect(state.audits).toHaveLength(0)
    expect(mailbox).toHaveLength(0)
    await createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, ['avery'], 'admin', now)
    expect(state.nights).toHaveLength(1)
  })
  it('a failure part-way through the invites rolls the whole night back and emails nobody', async () => {
    state.failInviteFor = 'blake'
    await expect(createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, ['avery', 'blake'], 'admin', now)).rejects.toThrow('db down')
    expect(state.nights).toHaveLength(0)
    expect(state.invites).toHaveLength(0)
    expect(state.audits).toHaveLength(0)
    expect(mailbox).toHaveLength(0)
  })
  it('adding to an existing night: a refused coach means nobody is added', async () => {
    const n = await createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, [], 'admin', now)
    mailbox.length = 0
    pause('blake')
    await expect(addCoaches(n.id, ['avery', 'blake'], 'admin', now)).rejects.toBeInstanceOf(PracticeError)
    expect(state.invites).toHaveLength(0)
    expect(mailbox).toHaveLength(0)
  })
})

describe('3. moving a coach to another night', () => {
  it('one "moved" email, with the old calendar entry line; only one invite left', async () => {
    const a = await createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, ['avery'], 'admin', now)
    const b = await createNight({ ...base, startsAt: at(5), hostUserId: 'admin' }, [], 'admin', now)
    mailbox.length = 0
    const r = await addCoaches(b.id, ['avery'], 'admin', now)
    expect(r).toEqual({ added: [], moved: ['avery'] })
    expect(state.invites.filter((i) => i.coachUserId === 'avery').map((i) => i.nightId)).toEqual([b.id])
    expect(mailbox).toHaveLength(1)
    expect(mailbox[0].subject).toMatch(/Your practice night is now/)
    expect(mailbox[0].html).toContain('If you added the old night to your calendar, please delete it.')
    expect(state.invites.some((i) => i.nightId === a.id)).toBe(false)
  })
  it('never into a night that has already started', async () => {
    const a = await createNight({ ...base, startsAt: at(1), hostUserId: 'host' }, [], 'admin', now)
    await createNight({ ...base, startsAt: at(3), hostUserId: 'admin' }, ['avery'], 'admin', now)
    mailbox.length = 0
    await expect(addCoaches(a.id, ['avery'], 'admin', new Date(at(1).getTime() + 60_000))).rejects.toThrow(/has started/)
    expect(state.invites.filter((i) => i.coachUserId === 'avery')).toHaveLength(1)
    expect(mailbox).toHaveLength(0)
  })
})

describe('4. changing a result', () => {
  async function started() {
    const n = await createNight({ ...base, startsAt: at(1), hostUserId: 'host' }, ['avery'], 'admin', now)
    return { n, inv: state.invites.find((i) => i.nightId === n.id)!, during: new Date(at(1).getTime() + 3600_000) }
  }
  it('the host fixes a wrong tap within 7 days; the coach path and audit follow', async () => {
    const { inv, during } = await started()
    await markResult(inv.id, 'DONE', { userId: 'host', isAdmin: false }, during)
    const r = await markResult(inv.id, 'SECOND_TRY', { userId: 'host', isAdmin: false }, during)
    expect(r.changed).toBe(true)
    expect(state.invites[0].result).toBe('SECOND_TRY')
    expect(state.paths.find((p) => p.coachId === 'cp-avery')!.practiceStatus).toBe('SECOND_TRY')
    expect(JSON.parse(state.audits.filter((a) => a.action === 'COACH_PATH_PRACTICE').at(-1)!.details).changedFrom).toBe('DONE')
  })
  it('a Ready coach: the host can’t turn Done into Second try, an admin can', async () => {
    const { inv, during } = await started()
    await markResult(inv.id, 'DONE', { userId: 'host', isAdmin: false }, during)
    state.paths.find((p) => p.coachId === 'cp-avery')!.readyAt = during
    await expect(markResult(inv.id, 'SECOND_TRY', { userId: 'host', isAdmin: false }, during)).rejects.toThrow(READY_NEEDS_ADMIN)
    expect(state.invites[0].result).toBe('DONE')
    await markResult(inv.id, 'SECOND_TRY', { userId: 'admin', isAdmin: true }, during)
    expect(state.invites[0].result).toBe('SECOND_TRY')
  })
  it('after 7 days only an admin can change it', async () => {
    const { inv, during } = await started()
    await markResult(inv.id, 'SECOND_TRY', { userId: 'host', isAdmin: false }, during)
    const late = at(9)
    await expect(markResult(inv.id, 'DONE', { userId: 'host', isAdmin: false }, late)).rejects.toThrow(/7 days/)
    await markResult(inv.id, 'DONE', { userId: 'admin', isAdmin: true }, late)
    expect(state.invites[0].result).toBe('DONE')
  })
})

describe('5. the day-before reminder with no working host', () => {
  const dayBefore = new Date(at(3).getTime() - 20 * 3600_000)
  it('a working host: host and coaches reminded, no admin bell', async () => {
    await createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, ['avery', 'blake'], 'admin', now)
    mailbox.length = 0; state.bells = []
    expect(await runPracticeNightReminders(dayBefore)).toBe(1)
    expect(mailbox.map((m) => m.to).sort()).toEqual(['avery@example.com', 'blake@example.com', 'host@example.com'])
    expect(state.bells.some((b) => b.title === NEEDS_HOST_TITLE)).toBe(false)
    mailbox.length = 0
    expect(await runPracticeNightReminders(dayBefore)).toBe(0)
    expect(mailbox).toHaveLength(0)
  })
  it('a paused host: the admins are told it needs a new host, the coaches are still reminded, the host is not', async () => {
    await createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, ['avery', 'blake'], 'admin', now)
    pause('host')
    mailbox.length = 0; state.bells = []
    await runPracticeNightReminders(dayBefore)
    expect(state.bells.filter((b) => b.title === NEEDS_HOST_TITLE).map((b) => b.userId)).toEqual(['admin'])
    expect(mailbox.map((m) => m.to).sort()).toEqual(['avery@example.com', 'blake@example.com'])
  })
  it('no host at all (removed login): same, and a paused coach is not reminded', async () => {
    const n = await createNight({ ...base, startsAt: at(3), hostUserId: 'host' }, ['avery', 'blake'], 'admin', now)
    state.nights.find((x) => x.id === n.id)!.hostUserId = null
    pause('blake')
    mailbox.length = 0; state.bells = []
    expect(await runPracticeNightReminders(dayBefore)).toBe(1)
    expect(state.bells.some((b) => b.title === NEEDS_HOST_TITLE)).toBe(true)
    expect(mailbox.map((m) => m.to)).toEqual(['avery@example.com'])
  })
})

describe('6. cancelling a night that has started', () => {
  it('tells everyone while it is still under way, nobody once it has ended', async () => {
    const n = await createNight({ ...base, startsAt: at(1), hostUserId: 'host' }, ['avery'], 'admin', now)
    mailbox.length = 0
    expect(await cancelNight(n.id, 'admin', new Date(at(1).getTime() + 30 * 60_000))).toEqual({ told: true })
    expect(mailbox.map((m) => m.to).sort()).toEqual(['avery@example.com', 'host@example.com'])
    const m = await createNight({ ...base, startsAt: at(2), hostUserId: 'host' }, [], 'admin', now)
    mailbox.length = 0
    expect(await cancelNight(m.id, 'admin', at(3))).toEqual({ told: false })
    expect(mailbox).toHaveLength(0)
  })
})
