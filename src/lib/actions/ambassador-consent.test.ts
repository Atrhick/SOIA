import { beforeEach, describe, expect, it, vi } from 'vitest'

// The parent's buttons and the admin's "Send again", against a small in-memory table.

type Row = { id: string; ambassadorId: string; tokenHash: string | null; requestedAt: Date; givenAt: Date | null; declinedAt: Date | null; closedAt?: Date | null; signature: string | null; relationship: string | null; sendCount: number }
const { state, db, session, mailbox } = vi.hoisted(() => {
  const state = { rows: [] as Row[], amb: { parentalConsentGiven: false, parentalConsentDate: null as Date | null }, writes: 0 }
  const match = (r: Row, w: Record<string, unknown>) => Object.entries(w).every(([k, v]) => (r as Record<string, unknown>)[k] === v)
  const table = {
    findUnique: async ({ where }: { where: Record<string, unknown> }) => state.rows.find((r) => match(r, where)) ?? null,
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      state.writes++
      const hit = state.rows.filter((r) => match(r, where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }
    },
    upsert: async ({ where, create, update }: { where: { ambassadorId: string }; create: Partial<Row>; update: Partial<Row> & { sendCount?: unknown } }) => {
      state.writes++
      const r = state.rows.find((x) => x.ambassadorId === where.ambassadorId)
      if (r) { const { sendCount, ...rest } = update; Object.assign(r, rest); r.sendCount += sendCount ? 1 : 0; return r }
      const n = { id: 'pc1', givenAt: null, declinedAt: null, closedAt: null, signature: null, relationship: null, sendCount: 1, ...create } as Row; state.rows.push(n); return n
    },
  }
  const db = {
    ambassadorParentConsent: table,
    ambassador: {
      update: async ({ data }: { data: typeof state.amb }) => { state.writes++; Object.assign(state.amb, data); return {} },
      findUnique: async () => ({ firstName: 'Sam', lastName: 'Young', email: 'sam@example.com', userId: 'u-sam', parentFirstName: 'Pat', parentEmail: 'pat@example.com', coach: { firstName: 'Casey', lastName: 'Coach', userId: 'u-coach' } }),
    },
    user: { findMany: async () => [{ id: 'u-admin' }] },
    adminNotification: { createMany: vi.fn(async () => ({ count: 2 })) },
    auditLog: { create: vi.fn(async () => ({})) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  }
  return { state, db, session: { user: {} as Record<string, unknown> }, mailbox: [] as { to: string; subject: string; html: string }[] }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => session) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async (m: { to: string; subject: string; html: string }) => { mailbox.push(m); return { sent: true } }) }))
vi.mock('@/lib/get-involved/server', () => ({ clientIp: async () => '1.1.1.1', rateLimited: () => false }))

import { confirmParentConsent, declineParentConsentForAmbassador, resendParentConsent } from './ambassador-consent'
import { openConsentRequest, loadConsentPage } from '@/lib/ambassador-consent/server'
import { consentBlocksSignIn } from '@/lib/ambassador-consent/core'

const form = (o: Record<string, string> = {}) => { const f = new FormData(); Object.entries({ signature: 'Pat Young', relationship: 'Parent', confirm: 'on', ...o }).forEach(([k, v]) => f.set(k, v)); return f }
const row = () => state.rows[0]
let token = ''

beforeEach(async () => {
  state.rows = []; state.amb = { parentalConsentGiven: false, parentalConsentDate: null }; mailbox.length = 0
  db.adminNotification.createMany.mockClear()
  token = await openConsentRequest(db as never, 'amb1')
  state.writes = 0
  session.user = { id: 'u-admin', role: 'ADMIN', isImpersonating: false }
})

describe('parent consent by email', () => {
  it('a new request: not consented, and sign-in is blocked', () => {
    expect(row().givenAt).toBeNull()
    expect(state.amb.parentalConsentGiven).toBe(false)
    expect(consentBlocksSignIn(row())).toBe(true)
  })
  it('opening the page changes nothing (only reads)', async () => {
    const page = await loadConsentPage(token)
    expect(page).not.toBeNull()
    expect(state.writes).toBe(0)
    expect(row().givenAt).toBeNull()
  })
  it('the parent says yes: consent with signature, relationship and time; sign-in allowed; team and young person told', async () => {
    expect(await confirmParentConsent(token, form({ relationship: 'Legal guardian' }))).toEqual({ success: true })
    expect(row()).toMatchObject({ signature: 'Pat Young', relationship: 'Legal guardian' })
    expect(row().givenAt).toBeInstanceOf(Date)
    expect(state.amb.parentalConsentGiven).toBe(true)
    expect(state.amb.parentalConsentDate).toEqual(row().givenAt)
    expect(consentBlocksSignIn(row())).toBe(false)
    const notified = (db.adminNotification.createMany.mock.calls[0] as unknown as [{ data: { userId: string }[] }])[0].data.map((d) => d.userId)
    expect(notified.sort()).toEqual(['u-admin', 'u-coach'])
    expect(mailbox.map((m) => m.to)).toEqual(['sam@example.com'])
  })
  it('a double click records once and both clicks succeed', async () => {
    const [a, b] = await Promise.all([confirmParentConsent(token, form()), confirmParentConsent(token, form({ signature: 'Someone Else' }))])
    expect(a).toEqual({ success: true }); expect(b).toEqual({ success: true })
    expect(row().signature).toBe('Pat Young')
    expect(mailbox).toHaveLength(1)
  })
  it('the form must be signed and ticked', async () => {
    expect(await confirmParentConsent(token, form({ confirm: '' }))).toHaveProperty('error')
    expect(await confirmParentConsent(token, form({ signature: ' ' }))).toHaveProperty('error')
    expect(await confirmParentConsent(token, form({ relationship: 'Neighbour' }))).toHaveProperty('error')
    expect(row().givenAt).toBeNull()
  })
  it('an expired link records nothing', async () => {
    row().requestedAt = new Date(Date.now() - 15 * 86400_000)
    expect(await confirmParentConsent(token, form())).toEqual({ error: expect.stringMatching(/expired/) })
    expect(row().givenAt).toBeNull()
  })
  it('the parent says no: stays not consented, still blocked, team told, nothing deleted; yes no longer works', async () => {
    expect(await declineParentConsentForAmbassador(token)).toEqual({ success: true })
    expect(row().declinedAt).toBeInstanceOf(Date)
    expect(state.rows).toHaveLength(1)
    expect(consentBlocksSignIn(row())).toBe(true)
    expect(db.adminNotification.createMany).toHaveBeenCalledTimes(1)
    expect(await confirmParentConsent(token, form())).toHaveProperty('error')
    expect(state.amb.parentalConsentGiven).toBe(false)
  })
  it('a used link stays used: after yes, "no" is refused and nothing changes', async () => {
    await confirmParentConsent(token, form())
    expect(await declineParentConsentForAmbassador(token)).toHaveProperty('error')
    expect(row().declinedAt).toBeNull()
  })
  it('Send again makes a new link and the old one stops working', async () => {
    row().requestedAt = new Date(Date.now() - 5 * 60_000)
    const r = await resendParentConsent('amb1')
    expect(r).toMatchObject({ success: true, emailed: true, to: 'pat@example.com' })
    expect(await confirmParentConsent(token, form())).toEqual({ error: 'This consent link is no longer valid.' })
    const fresh = /parent-consent\/([0-9a-f]{64})/.exec(mailbox[0].html)?.[1] as string
    expect(fresh).not.toBe(token)
    expect(await confirmParentConsent(fresh, form())).toEqual({ success: true })
  })
  it('Send again after a no needs the admin to confirm, and names the date of the no', async () => {
    await declineParentConsentForAmbassador(token)
    row().requestedAt = new Date(Date.now() - 5 * 60_000)
    const r = await resendParentConsent('amb1')
    expect(r).toMatchObject({ error: expect.stringMatching(/said no/), saidNoOn: row().declinedAt?.toISOString() })
    expect(row().declinedAt).not.toBeNull()
    expect(mailbox).toHaveLength(0)
    expect(await resendParentConsent('amb1', { askAgainAfterNo: true })).toMatchObject({ success: true, emailed: true })
    expect(row().declinedAt).toBeNull()
    expect(mailbox).toHaveLength(1)
  })
  it('the parent email carries the link and no login details', async () => {
    row().requestedAt = new Date(Date.now() - 5 * 60_000)
    await resendParentConsent('amb1')
    expect(mailbox[0].to).toBe('pat@example.com')
    expect(mailbox[0].html).not.toMatch(/password/i)
  })
  it('only admins can send again, never while viewing as someone, never after a yes', async () => {
    row().requestedAt = new Date(Date.now() - 5 * 60_000)
    session.user = { id: 'u-coach', role: 'COACH', isImpersonating: false }
    expect(await resendParentConsent('amb1')).toEqual({ error: 'Unauthorized' })
    session.user = { id: 'u-admin', role: 'ADMIN', isImpersonating: true }
    expect(await resendParentConsent('amb1')).toHaveProperty('error')
    expect(mailbox).toHaveLength(0)
    session.user = { id: 'u-admin', role: 'ADMIN', isImpersonating: false }
    await confirmParentConsent(token, form())
    expect(await resendParentConsent('amb1')).toHaveProperty('error')
  })
  it('a made-up or malformed link finds nothing', async () => {
    expect(await confirmParentConsent('a'.repeat(64), form())).toHaveProperty('error')
    expect(await confirmParentConsent('../x', form())).toHaveProperty('error')
    expect(await loadConsentPage('nope')).toBeNull()
  })
})
