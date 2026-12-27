import { beforeEach, describe, expect, it, vi } from 'vitest'

// createAmbassadorAccount: an under-18 starts with no consent and a parent email; 18+ is unchanged.

const { db, created, mails } = vi.hoisted(() => {
  const created = { ambassador: null as Record<string, unknown> | null, consent: null as Record<string, unknown> | null, users: [] as Record<string, unknown>[] }
  const mails: { to: string }[] = []
  const db: Record<string, unknown> = {
    coachProfile: { findUnique: async () => ({ id: 'coach1' }) },
    user: { findFirst: vi.fn(async () => null as unknown), create: async ({ data }: { data: Record<string, unknown> }) => { created.users.push(data); return { id: `u${created.users.length}`, ...data } } },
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

const coachReady = vi.hoisted(() => ({ value: true }))
vi.mock('@/lib/coach-path/server', () => ({
  coachMayTakeNewAmbassadors: vi.fn(async () => coachReady.value),
  newAmbassadorRefusal: vi.fn(async () => (coachReady.value ? null : "This coach isn't Ready yet, so they can't take new young people. They keep the ones they already have.")),
}))
import { createAmbassadorAccount } from './ambassador-auth'

const yearsAgo = (n: number) => { const d = new Date(); d.setFullYear(d.getFullYear() - n); d.setDate(d.getDate() - 2); return d.toISOString().slice(0, 10) }
const form = (age: number) => {
  const f = new FormData()
  const v: Record<string, string> = { coachId: 'coach1', firstName: 'Sam', lastName: 'Young', email: 'sam@example.com', password: 'Passw0rdOK', dateOfBirth: yearsAgo(age) }
  if (age < 18) Object.assign(v, { parentFirstName: 'Pat', parentLastName: 'Young', parentEmail: 'pat@example.com', parentRelationship: 'Mother' })
  Object.entries(v).forEach(([k, x]) => f.set(k, x))
  return f
}

beforeEach(() => { coachReady.value = true; created.ambassador = null; created.consent = null; created.users = []; mails.length = 0; sendResult.sent = true })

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
  it("the parent's email can't be the child's own, in any letter case", async () => {
    const f = form(15); f.set('email', 'Sam.Young@Example.com'); f.set('parentEmail', ' SAM.YOUNG@example.COM ')
    expect(await createAmbassadorAccount(f)).toEqual({ error: "The parent or guardian's email must be different from the ambassador's email." })
    expect(created.ambassador).toBeNull()
    expect(mails).toHaveLength(0)
  })
  it('emails are stored lowercased and existing accounts are matched ignoring case', async () => {
    const f = form(15); f.set('email', 'Sam@Example.com'); f.set('parentEmail', 'Pat@Example.com')
    await createAmbassadorAccount(f)
    expect(created.users.map((u) => u.email)).toEqual(['sam@example.com', 'pat@example.com'])
    expect(created.ambassador).toMatchObject({ email: 'sam@example.com', parentEmail: 'pat@example.com' })
    const calls = ((db.user as { findFirst: { mock: { calls: unknown[][] } } }).findFirst.mock.calls).map((c) => c[0])
    expect(calls).toContainEqual(expect.objectContaining({ where: { email: { equals: 'sam@example.com', mode: 'insensitive' } } }))
    expect(calls).toContainEqual(expect.objectContaining({ where: { email: { equals: 'pat@example.com', mode: 'insensitive' } } }))
  })
  it('an existing account with the same email in other letters is refused', async () => {
    ;(db.user as { findFirst: { mockResolvedValueOnce: (v: unknown) => void } }).findFirst.mockResolvedValueOnce({ id: 'old' })
    const f = form(19); f.set('email', 'SAM@example.com')
    expect(await createAmbassadorAccount(f)).toEqual({ error: 'An account with this email already exists' })
  })
  it("coach path: refused when the chosen coach isn't Ready; nothing is created", async () => {
    coachReady.value = false
    expect(await createAmbassadorAccount(form(19))).toEqual({ error: expect.stringMatching(/isn't Ready/) })
    expect(created.ambassador).toBeNull()
  })
  it('18 or over: unchanged (no consent request, no parent email)', async () => {
    const r = await createAmbassadorAccount(form(19))
    expect(r).toMatchObject({ success: true, parentConsent: null })
    expect(created.consent).toBeNull()
    expect(created.ambassador).toMatchObject({ parentalConsentGiven: false, parentalConsentDate: null })
    expect(mails).toHaveLength(0)
  })
})
