import { fallbackView } from '@/lib/login-status'
import { rolesOf } from '@/lib/roles'

type Facts = { status: string; role: string; extraRoles: string[]; coachId: string | null; ambassadorId: string | null }

/**
 * "Not set up" in Admin > Users (QA 2026-12-27): an ACTIVE login that sign-in refuses with "This login isn't set up
 * yet", because no role it holds has the profile it needs (the same fallbackView the session check uses).
 * Returns why, in plain words, or null when the login works (or is switched off, which shows as switched off).
 */
export function notSetUpReason(f: Facts): string | null {
  if (f.status !== 'ACTIVE') return null
  if (fallbackView(f as Parameters<typeof fallbackView>[0])) return null
  const roles = rolesOf(f as Parameters<typeof rolesOf>[0])
  const missing = [
    roles.includes('COACH') && !f.coachId ? 'no coach profile' : null,
    roles.includes('AMBASSADOR') && !f.ambassadorId ? 'no ambassador profile' : null,
  ].filter(Boolean)
  return `Can't sign in: ${missing.length ? missing.join(' and ') : 'no role it can open'}. Fix it under Roles in their settings.`
}
