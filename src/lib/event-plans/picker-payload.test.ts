import { beforeEach, describe, expect, it, vi } from 'vitest'

// N5 (QA round 3): no email may reach the page data (RSC payload) for viewers who may not see emails. These tests
// run the real loaders against a fake database and look at everything they return, not only the labels.
const USERS = [
  { id: 'u1', email: 'jordan.one@example.org', name: 'Jordan Ellis', role: 'COACH' },
  { id: 'u2', email: 'jordan.two@example.org', name: 'Jordan Ellis', role: 'COACH' },
  { id: 'u3', email: 'sam@example.org', name: 'Sam Lee', role: 'ADMIN' },
  { id: 'u4', email: 'mia@example.org', name: 'Mia Lopez', role: 'AMBASSADOR' },
  { id: 'u5', email: 'mia.adult@example.org', name: 'Mia Lopez', role: 'AMBASSADOR' },
]
const findMany = vi.fn(async (args: { select: Record<string, unknown> }) =>
  USERS.map((u) => (args?.select?.email ? { id: u.id, email: u.email } : { id: u.id }))
)

vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))
// The loaders here never read guests; mocked so these tests don't depend on the guests module.
vi.mock('./guests', () => ({ guestAccessFor: () => 'COUNTS' }))
vi.mock('./guests-server', () => ({ guestCounts: vi.fn(), guestTeamsOf: () => [] }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findMany: (a: { select: Record<string, unknown> }) => findMany(a) },
    event: { findUnique: async () => ({ id: 'e1', name: 'Summit', startDate: new Date('2027-03-01T15:00:00Z'), location: null, plan: null }) },
  },
  default: {},
}))
vi.mock('@/lib/tasks/server', () => ({
  loadPeople: async (ids: string[]) =>
    new Map(ids.map((id) => {
      const u = USERS.find((x) => x.id === id)!
      return [id, { name: u.name, role: u.role, extraRoles: [] }]
    })),
}))
vi.mock('./safeguarding-server', () => ({ minorIdsAmong: async () => new Set(['u4']), syncPlanChannel: vi.fn() }))
vi.mock('./saved-templates-server', () => ({ listSavedTemplates: async () => [], savedTemplateForCreate: vi.fn() }))

import { assignablePeople, getPlanSetupData } from './server'

const hasEmail = (x: unknown) => /@example\.org/.test(JSON.stringify(x))

beforeEach(() => findMany.mockClear())

describe('assignablePeople (team lead/member, task owner, supervisor pickers)', () => {
  it('without email rights: never reads an email, labels "Name · Role", numbers people who share both', async () => {
    const out = await assignablePeople({ showEmails: false })
    expect(findMany.mock.calls.length > 0 && findMany.mock.calls.every(([a]) => Boolean(a?.select) && !a.select.email)).toBe(true)
    expect(hasEmail(out)).toBe(false)
    expect(out.map((p) => p.name)).toEqual([
      'Jordan Ellis · Coach · 1',
      'Jordan Ellis · Coach · 2',
      'Mia Lopez · Ambassador · 1',
      'Sam Lee · Admin',
      'Mia Lopez · Ambassador · 2', // the under-18, listed after the adults
    ])
    expect(Object.keys(out[0]).sort()).toEqual(['id', 'isMinor', 'name', 'plainName'])
  })
  it('A8: carries the plain name for sentences ("Mia Lopez is under 18"), never the picker label', async () => {
    const out = await assignablePeople({ showEmails: true })
    const minor = out.find((p) => p.id === 'u4')!
    expect(minor.plainName).toBe('Mia Lopez')
    expect(`${minor.plainName} is under 18.`).toBe('Mia Lopez is under 18.')
    expect(out.find((p) => p.id === 'u1')?.plainName).toBe('Jordan Ellis')
    expect(out.every((p) => !p.plainName.includes('·') && !p.plainName.includes('@'))).toBe(true)
  })
  it("with email rights (admin / FULL): emails tell apart adults only; an under-18's never appears", async () => {
    const out = await assignablePeople({ showEmails: true })
    const json = JSON.stringify(out)
    expect(json).toContain('jordan.one@example.org')
    expect(json).toContain('mia.adult@example.org')
    expect(json).not.toContain('"mia@example.org')
    expect(json).not.toContain('sam@example.org')
    expect(out.find((p) => p.id === 'u4')?.name).toBe('Mia Lopez · Ambassador')
  })
  it('cuts the pool down before labelling (coach events)', async () => {
    const out = await assignablePeople({ showEmails: false, only: (id) => id !== 'u2' })
    expect(out.find((p) => p.id === 'u1')?.name).toBe('Jordan Ellis · Coach')
  })
})

describe('getPlanSetupData (set-up lead pickers)', () => {
  it('coach set-up (no email rights): no email anywhere in the returned data, no under-18s', async () => {
    const data = await getPlanSetupData('e1', { showEmails: false })
    expect(hasEmail(data)).toBe(false)
    expect(findMany.mock.calls.length > 0 && findMany.mock.calls.every(([a]) => Boolean(a?.select) && !a.select.email)).toBe(true)
    expect(data!.adults.map((a) => a.label)).toEqual(['Jordan Ellis · Coach · 1', 'Jordan Ellis · Coach · 2', 'Mia Lopez · Ambassador', 'Sam Lee · Admin'])
    expect(data!.adults.every((a) => !('email' in a))).toBe(true)
  })
  it('admin set-up: the email appears only inside the label of people who share name and role', async () => {
    const data = await getPlanSetupData('e1', { showEmails: true })
    expect(data!.adults.map((a) => a.label)).toEqual([
      'Jordan Ellis · Coach · jordan.one@example.org',
      'Jordan Ellis · Coach · jordan.two@example.org',
      'Mia Lopez · Ambassador',
      'Sam Lee · Admin',
    ])
    expect(data!.adults.every((a) => !('email' in a))).toBe(true)
    expect(JSON.stringify(data)).not.toContain('sam@example.org')
  })
})
