/**
 * Switched-off logins (QA 2026-12-27). Every auth() call runs the jwt callback, which runs checkLogin: the login's
 * status and roles are read from the database (cached up to 60 seconds per server), so a login that is no longer
 * ACTIVE, or was deleted, is signed out within a minute everywhere: pages, server actions and API routes.
 * A removed role ends that view; "view as" ends if the admin's own login is switched off or loses ADMIN.
 *
 * Database errors: the last known answer is used; with none, the session is kept (fail open). A blip must not sign
 * everyone out, and while the database is down nothing a switched-off person tries can work anyway.
 */
import type { JWT } from '@auth/core/jwt'
import type { UserRole } from '@prisma/client'
import { rolesOf } from './roles'

export interface LoginFacts {
  status: string
  role: string
  extraRoles: string[]
  coachId: string | null
  ambassadorId: string | null
}
export type LoginLookup = (userId: string) => Promise<LoginFacts | null>

export const LOGIN_CHECK_TTL_MS = 60_000
const MAX_CACHED = 5000
const cache = new Map<string, { at: number; facts: LoginFacts | null }>()

/** Drop the cached answer for this login (call after changing its status or roles, so this server sees it at once). */
export function forgetLogin(userId: string): void {
  cache.delete(userId)
}
/** Tests only. */
export function clearLoginCache(): void {
  cache.clear()
}

const UNKNOWN = Symbol('unknown')
async function factsFor(id: string, lookup: LoginLookup, now: number): Promise<LoginFacts | null | typeof UNKNOWN> {
  const hit = cache.get(id)
  if (hit && now - hit.at < LOGIN_CHECK_TTL_MS) return hit.facts
  try {
    const facts = await lookup(id)
    if (cache.size >= MAX_CACHED) cache.clear()
    cache.set(id, { at: now, facts })
    return facts
  } catch (e) {
    console.error('[AUTH] login check failed; keeping the session', e instanceof Error ? e.message : e)
    return hit ? hit.facts : UNKNOWN
  }
}

/** The role this login may be seen as, with its profile id, or null when it doesn't hold it (or has no profile). */
function viewFor(f: LoginFacts, role: string): { role: UserRole; coachId?: string; ambassadorId?: string } | null {
  if (!rolesOf(f).includes(role)) return null
  if (role === 'COACH' && !f.coachId) return null
  if (role === 'AMBASSADOR' && !f.ambassadorId) return null
  return { role: role as UserRole, coachId: role === 'COACH' ? f.coachId! : undefined, ambassadorId: role === 'AMBASSADOR' ? f.ambassadorId! : undefined }
}
/** Their first role that still works (highest first). */
function fallbackView(f: LoginFacts) {
  for (const r of rolesOf(f)) {
    const v = viewFor(f, r)
    if (v) return v
  }
  return null
}

export type LoginCheck = { token: JWT; off: false } | { token: null; off: true }

/**
 * The token to keep, possibly corrected (a removed role, an ended view), or { off: true } to sign out.
 * Never trusts anything in the token except the ids it looks up.
 */
export async function checkLogin(token: JWT, lookup: LoginLookup, now = Date.now()): Promise<LoginCheck> {
  const ownId = token.isImpersonating && token.originalAdminId ? token.originalAdminId : token.id
  if (!ownId) return { token, off: false }
  const own = await factsFor(ownId, lookup, now)
  if (own === UNKNOWN) return { token, off: false }
  if (!own || own.status !== 'ACTIVE') return { token: null, off: true }

  if (token.isImpersonating && token.originalAdminId) {
    const backToOwn = (): LoginCheck => {
      const v = viewFor(own, 'ADMIN') ?? fallbackView(own)
      if (!v) return { token: null, off: true }
      return { off: false, token: { ...token, id: ownId, role: v.role, coachId: v.coachId, ambassadorId: v.ambassadorId, isImpersonating: false, originalAdminId: undefined, impersonatingAt: undefined } }
    }
    if (!viewFor(own, 'ADMIN')) return backToOwn()
    // The person being viewed may be switched off (an admin can still look), but must still exist and hold the role.
    const target = await factsFor(token.id, lookup, now)
    if (target === UNKNOWN) return { token, off: false }
    const v = target ? viewFor({ ...target, status: 'ACTIVE' }, token.role) : null
    if (!v) return backToOwn()
    if (v.coachId !== token.coachId || v.ambassadorId !== token.ambassadorId) return { off: false, token: { ...token, coachId: v.coachId, ambassadorId: v.ambassadorId } }
    return { token, off: false }
  }

  const v = viewFor(own, token.role) ?? fallbackView(own)
  if (!v) return { token: null, off: true }
  if (v.role === token.role && v.coachId === token.coachId && v.ambassadorId === token.ambassadorId) return { token, off: false }
  return { off: false, token: { ...token, role: v.role, coachId: v.coachId, ambassadorId: v.ambassadorId } }
}
