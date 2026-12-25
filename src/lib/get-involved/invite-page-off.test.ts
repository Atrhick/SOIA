import { describe, expect, it, vi } from 'vitest'

// Release B: a 17-and-under whose parent didn't tick the public invite page has no /join page.
const { db, user } = vi.hoisted(() => {
  const user = { value: null as unknown }
  const db: Record<string, unknown> = { user: { findUnique: vi.fn(async () => user.value) } }
  return { db, user }
})
vi.mock('@/lib/prisma', () => ({ prisma: db, default: db }))
vi.mock('@/lib/push', () => ({ sendPushToUser: vi.fn() }))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Map()) }))
vi.mock('@/lib/email', () => ({ sendEmail: vi.fn() }))

import { invitePageOff, inviterBySlug } from './server'

describe('public invite page switch', () => {
  it('off: /join/<slug> finds no inviter (page, sign-ups and photo all use this)', async () => {
    user.value = { id: 'u1', status: 'ACTIVE', role: 'AMBASSADOR', extraRoles: [], invitePageOffAt: new Date() }
    expect(await inviterBySlug('robin')).toBeNull()
    expect(await invitePageOff('u1')).toBe(true)
  })
  it('on (everyone before Release B, or the parent ticked it): unchanged', async () => {
    user.value = { id: 'u1', status: 'ACTIVE', role: 'AMBASSADOR', extraRoles: [], invitePageOffAt: null }
    expect(await inviterBySlug('robin')).toEqual({ id: 'u1', status: 'ACTIVE', role: 'AMBASSADOR', extraRoles: [] })
    expect(await invitePageOff('u1')).toBe(false)
  })
})
