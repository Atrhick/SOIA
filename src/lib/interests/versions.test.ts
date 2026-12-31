import { beforeEach, describe, expect, it, vi } from 'vitest'

// Publish and throw-away act only on the draft revision they checked. A save that lands between the read and the
// write (saves don't take the lock) must stop them, and the transaction must be rolled back (Refused is thrown).
const db = vi.hoisted(() => ({
  draft: null as null | { id: string; number: number; status: string; revision: number; content: unknown },
  writeCount: 1,
  calls: [] as { op: string; args: unknown }[],
}))
vi.mock('@/lib/prisma', () => {
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    interestVersion: {
      findFirst: vi.fn(async () => db.draft),
      findMany: vi.fn(async () => [{ number: 1 }]),
      updateMany: vi.fn(async (args: { where: { status: string } }) => { db.calls.push({ op: 'updateMany', args }); return { count: args.where.status === 'LIVE' ? 1 : db.writeCount } }),
      deleteMany: vi.fn(async (args: unknown) => { db.calls.push({ op: 'deleteMany', args }); return { count: db.writeCount } }),
    },
    auditLog: { create: vi.fn(async (args: unknown) => { db.calls.push({ op: 'audit', args }) }) },
  }
  const p = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) }
  return { default: p, prisma: p }
})
vi.mock('@/lib/interests-switch', () => ({ INTERESTS_STAGE_1: true, INTERESTS_STAGE_2: true, INTERESTS_STAGE_3: false, INTERESTS_STAGE_4: false }))
vi.mock('@/lib/coach-path/safety-page-server', () => ({ loadSafetyPage: vi.fn() }))
vi.mock('@/lib/get-involved/server', () => ({ userDisplayName: vi.fn(async () => ({ full: 'Alex Admin' })) }))
vi.mock('@/lib/get-involved/offer', () => ({ getInviteProfile: vi.fn() }))

import { discardDraft, publishDraft } from './server'
import { SEEDS } from './content'

beforeEach(() => {
  db.draft = { id: 'd2', number: 2, status: 'DRAFT', revision: 3, content: SEEDS.young }
  db.writeCount = 1
  db.calls = []
})

describe('publish', () => {
  it('moves the draft only with its id, DRAFT status and the checked revision', async () => {
    expect(await publishDraft('young', 'd2', 3, 'u1')).toEqual({ number: 2 })
    const move = db.calls.find((c) => c.op === 'updateMany' && (c.args as { where: { status: string } }).where.status === 'DRAFT')
    expect((move!.args as { where: unknown }).where).toEqual({ id: 'd2', status: 'DRAFT', revision: 3 })
    expect(db.calls.some((c) => c.op === 'audit')).toBe(true)
  })
  it('a save that lands in between stops it: rolled back, not audited', async () => {
    db.writeCount = 0
    await expect(publishDraft('young', 'd2', 3, 'u1')).resolves.toBe('The draft has changed since you opened it. Please reload.')
    expect(db.calls.some((c) => c.op === 'audit')).toBe(false)
  })
  it('an older revision is refused before anything is written', async () => {
    expect(await publishDraft('young', 'd2', 2, 'u1')).toMatch(/changed since you opened it/)
    expect(db.calls).toEqual([])
  })
})

describe('throw away', () => {
  it('deletes only with its id, DRAFT status and the checked revision', async () => {
    expect(await discardDraft('young', 'd2', 3, 'u1')).toBe(true)
    expect((db.calls.find((c) => c.op === 'deleteMany')!.args as { where: unknown }).where).toEqual({ id: 'd2', status: 'DRAFT', revision: 3 })
  })
  it('a save that lands in between keeps the draft', async () => {
    db.writeCount = 0
    expect(await discardDraft('young', 'd2', 3, 'u1')).toMatch(/changed since you opened it/)
    expect(db.calls.some((c) => c.op === 'audit')).toBe(false)
  })
})
