import { beforeEach, describe, expect, it, vi } from 'vitest'

// "I posted it" is refused on the server for an under-18; others are unchanged.
const { db, minor } = vi.hoisted(() => {
  const minor = { value: false }
  const db: Record<string, unknown> = {
    outreachShare: { count: vi.fn(async () => 0), create: vi.fn(async () => ({})), findFirst: vi.fn(async () => null), update: vi.fn(async () => ({})) },
  }
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db)
  return { db, minor }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u1', role: 'AMBASSADOR' } })) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/messaging/guardians-server', () => ({ ambassadorIsMinor: vi.fn(async () => minor.value) }))
vi.mock('@/lib/get-involved/program-welcome-server', () => ({ userOwnsProgram: vi.fn(async () => true) }))
const pageOff = vi.hoisted(() => ({ value: false }))
vi.mock('@/lib/get-involved/server', () => ({ invitePageOff: vi.fn(async () => pageOff.value) }))

import { recordShare } from './outreach-share'
const create = (db.outreachShare as { create: ReturnType<typeof vi.fn> }).create
beforeEach(() => create.mockClear())

describe('recordShare and under-18s', () => {
  it('refuses a public post from an under-18', async () => {
    minor.value = true
    expect(await recordShare({ kind: 'FIRST', channel: 'POST' })).toEqual({ ok: false, error: expect.stringMatching(/for adults/) })
    expect(create).not.toHaveBeenCalled()
  })
  it('an under-18 can still log a message to someone they know', async () => {
    minor.value = true
    expect(await recordShare({ kind: 'FIRST', channel: 'TEXT', firstName: 'Sam' })).toEqual({ ok: true })
  })
  it('invite page off: every share write is refused (Release B, QA round 1)', async () => {
    pageOff.value = true
    minor.value = true
    expect(await recordShare({ kind: 'FIRST', channel: 'TEXT', firstName: 'Sam' })).toEqual({ ok: false, error: expect.stringMatching(/invite page is turned off/) })
    expect(create).not.toHaveBeenCalled()
    pageOff.value = false
  })
  it('an adult can log a public post', async () => {
    minor.value = false
    expect(await recordShare({ kind: 'FIRST', channel: 'POST' })).toEqual({ ok: true })
  })
})
