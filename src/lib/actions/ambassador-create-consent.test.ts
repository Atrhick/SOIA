import { beforeEach, describe, expect, it, vi } from 'vitest'

// createAmbassadorAccount: an under-18 starts with no consent and a parent email; 18+ is unchanged.

const { db, created, mails } = vi.hoisted(() => {
  const created = { ambassador: null as Record<string, unknown> | null, consent: null as Record<string, unknown> | null, users: [] as Record<string, unknown>[] }
  const mails: { to: string }[] = []
  const db: Record<string, unknown> = {
    coachProfile: { findUnique: async () => ({ id: 'coach1' }) },
    user: { findUnique: async () => null, create: async ({ data }: { data: Record<string, unknown> }) => { created.users.push(data); return { id: `u${created.users.length}`, ...data } } },
    ambassador: {
      create: async ({ data }: { data: Record<string, unknown> }) => { created.ambassador = data; return { id: 'amb1', ...data } },
      findUnique: async () => ({ firstName: 'Sam', parentFirstName: 'Pat', parentEmail: 'pat@example.com', coach: { firstName: 'Casey', lastName: 'Coach' } }),
    },
    ambassadorOnboardingTask: { findMany: async () => [] },
    ambassadorOnboardingProgress: { createMany: async () => ({}) },
    ambassadorParentConsent: { upsert: async ({ create }: { create: Record<string, unknown> }) => { created.consent = create; return create } },
    userFeaturePermission: { createMany: async () => ({}) },
    auditLog: { create: async () => ({}) },
  }
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db)
  return { db, created, mails }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'admin1', role: 'ADMIN' } })) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('bcryptjs', () => ({ default: { hash: async () => 'hash' } }))
const sendResult = { sent: true }
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn(async (m: { to: string }) => { mails.push(m); return sendResult }) }))

import { createAmbassadorAccount } from './ambassador-auth'

const yearsAgo = (n: number) => { const d = new Date(); d.setFullYear(d.getFullYear() - n); d.setDate(d.getDate() - 2); return d.toISOString().slice(0, 10) }
const form = (age: number) => {
  const f = new FormData()
  const v: Record<string, string> = { coachId: 'coach1', firstName: 'Sam', lastName: 'Young', email: 'sam@example.com', password: 'Passw0rdOK', dateOfBirth: yearsAgo(age) }
  if (age < 18) Object.assign(v, { parentFirstName: 'Pat', parentLastName: 'Young', parentEmail: 'pat@example.com', parentRelationship: 'Mother' })
  Object.entries(v).forEach(([k, x]) => f.set(k, x))
  return f
}

beforeEach(() => { created.ambassador = null; created.consent = null; created.users = []; mails.length = 0; sendResult.sent = true })

describe('creating an ambassador with the admin form', () => {
  it('under 18: consent NOT recorded, no date; a consent request is opened and the parent emailed', async () => {
    const r = await createAmbassadorAccount(form(15))
    expect(r).toMatchObject({ success: true, parentConsent: { emailed: true, to: 'pat@example.com' } })
    expect(created.ambassador).toMatchObject({ parentalConsentGiven: false, parentalConsentDate: null })
    expect(created.consent).toMatchObject({ ambassadorId: 'amb1' })
    expect(String(created.consent?.tokenHash)).toMatch(/^[0-9a-f]{64}$/)
    expect(mails.map((m) => m.to)).toEqual(['pat@example.com'])
  })
  it('under 18 with a failed email: still created, still waiting, and the admin is told', async () => {
    sendResult.sent = false
    const r = await createAmbassadorAccount(form(15))
    expect(r).toMatchObject({ success: true, parentConsent: { emailed: false } })
    expect(created.consent).not.toBeNull()
    expect(created.ambassador).toMatchObject({ parentalConsentGiven: false })
  })
  it('18 or over: unchanged (no consent request, no parent email)', async () => {
    const r = await createAmbassadorAccount(form(19))
    expect(r).toMatchObject({ success: true, parentConsent: null })
    expect(created.consent).toBeNull()
    expect(created.ambassador).toMatchObject({ parentalConsentGiven: false, parentalConsentDate: null })
    expect(mails).toHaveLength(0)
  })
})
