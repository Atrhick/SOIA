import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { JWT } from '@auth/core/jwt'
import { checkLogin, clearLoginCache, forgetLogin, LOGIN_CHECK_TTL_MS, type LoginFacts } from './login-status'

const coach: LoginFacts = { status: 'ACTIVE', role: 'COACH', extraRoles: [], coachId: 'cp1', ambassadorId: null }
const admin: LoginFacts = { status: 'ACTIVE', role: 'ADMIN', extraRoles: [], coachId: null, ambassadorId: null }
const coachToken = (): JWT => ({ id: 'u1', role: 'COACH', coachId: 'cp1' }) as JWT
const viewAs = (): JWT => ({ id: 'u1', role: 'COACH', coachId: 'cp1', isImpersonating: true, originalAdminId: 'a1', impersonatingAt: 1 }) as JWT

let db: Record<string, LoginFacts | null>
let fail = false
const lookup = vi.fn(async (id: string) => { if (fail) throw new Error('db down'); return db[id] ?? null })
beforeEach(() => { clearLoginCache(); lookup.mockClear(); fail = false; db = { u1: { ...coach }, a1: { ...admin } } })

describe('switched-off logins (QA 2026-12-27)', () => {
  it('an active login is unaffected, and the token is the same object', async () => {
    const t = coachToken()
    expect(await checkLogin(t, lookup)).toEqual({ off: false, token: t })
  })
  it('a status change ends the session within the 60 second cache', async () => {
    const t0 = 1_000_000
    expect((await checkLogin(coachToken(), lookup, t0)).off).toBe(false)
    db.u1 = { ...coach, status: 'INACTIVE' }
    expect((await checkLogin(coachToken(), lookup, t0 + 1000)).off).toBe(false) // still cached
    expect((await checkLogin(coachToken(), lookup, t0 + LOGIN_CHECK_TTL_MS)).off).toBe(true)
    db.u1 = { ...coach, status: 'SUSPENDED' }
    expect((await checkLogin(coachToken(), lookup, t0 + LOGIN_CHECK_TTL_MS + 1)).off).toBe(true)
  })
  it('forgetLogin makes this server see the change at once', async () => {
    await checkLogin(coachToken(), lookup, 5)
    db.u1 = { ...coach, status: 'INACTIVE' }
    forgetLogin('u1')
    expect((await checkLogin(coachToken(), lookup, 6)).off).toBe(true)
  })
  it('a deleted user is out', async () => {
    db.u1 = null
    expect(await checkLogin(coachToken(), lookup)).toEqual({ off: true, token: null })
  })
  it('one database read per login per minute; none in between', async () => {
    for (let i = 0; i < 20; i++) await checkLogin(coachToken(), lookup, 100 + i * 1000)
    expect(lookup).toHaveBeenCalledTimes(1)
    await checkLogin(coachToken(), lookup, 100 + LOGIN_CHECK_TTL_MS)
    expect(lookup).toHaveBeenCalledTimes(2)
  })
  it('a database error keeps the session (last known answer, or fail open)', async () => {
    fail = true
    const t = coachToken()
    expect(await checkLogin(t, lookup, 10)).toEqual({ off: false, token: t }) // nothing known: kept
    fail = false
    db.u1 = { ...coach, status: 'INACTIVE' }
    await checkLogin(coachToken(), lookup, 20) // learns it's off
    fail = true
    expect((await checkLogin(coachToken(), lookup, 20 + LOGIN_CHECK_TTL_MS + 5)).off).toBe(true) // stale answer still used
  })
  it('a removed role ends that view: a coach who is now only an ambassador sees the ambassador view', async () => {
    db.u1 = { status: 'ACTIVE', role: 'AMBASSADOR', extraRoles: [], coachId: null, ambassadorId: 'am1' }
    const r = await checkLogin(coachToken(), lookup)
    expect(r.off).toBe(false)
    expect(r.token).toMatchObject({ id: 'u1', role: 'AMBASSADOR', ambassadorId: 'am1', coachId: undefined })
  })
  it('the coach role kept as an extra role still works; no role left at all signs out', async () => {
    db.u1 = { ...coach, role: 'ADMIN', extraRoles: ['COACH'] }
    expect((await checkLogin(coachToken(), lookup)).token).toMatchObject({ role: 'COACH', coachId: 'cp1' })
    clearLoginCache()
    db.u1 = { ...coach, coachId: null } // coach profile gone
    expect((await checkLogin(coachToken(), lookup)).off).toBe(true)
  })
})

describe('view as', () => {
  it("the admin's own login switched off: signed out completely", async () => {
    db.a1 = { ...admin, status: 'INACTIVE' }
    expect((await checkLogin(viewAs(), lookup)).off).toBe(true)
  })
  it('an admin viewing as a switched-off coach can still look', async () => {
    db.u1 = { ...coach, status: 'INACTIVE' }
    const t = viewAs()
    expect(await checkLogin(t, lookup)).toEqual({ off: false, token: t })
  })
  it('the admin loses ADMIN: the view ends and they are back in their own view', async () => {
    db.a1 = { ...coach, coachId: 'cp9' }
    expect((await checkLogin(viewAs(), lookup)).token).toMatchObject({ id: 'a1', role: 'COACH', coachId: 'cp9', isImpersonating: false, originalAdminId: undefined })
  })
  it('the coach being viewed is deleted or no longer a coach: back to the admin view', async () => {
    db.u1 = null
    expect((await checkLogin(viewAs(), lookup)).token).toMatchObject({ id: 'a1', role: 'ADMIN', isImpersonating: false })
    clearLoginCache()
    db.u1 = { ...coach, role: 'PARENT', coachId: null }
    expect((await checkLogin(viewAs(), lookup)).token).toMatchObject({ id: 'a1', role: 'ADMIN' })
  })
})
