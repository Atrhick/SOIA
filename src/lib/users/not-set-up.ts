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
  const noCoach = roles.includes('COACH') && !f.coachId
  const noAmbassador = roles.includes('AMBASSADOR') && !f.ambassadorId
  // The steps match setUserRoles (QA 2026-12-27): Roles makes an ambassador profile only for 18 or over.
  if (noAmbassador && !noCoach) return NO_AMBASSADOR_PROFILE
  if (noCoach && !noAmbassador) return "Can't sign in: no coach profile yet. Add it under Roles in their settings."
  if (noCoach && noAmbassador) return `Can't sign in: no coach or ambassador profile yet. Add the coach profile under Roles in their settings. ${AMBASSADOR_STEPS}`
  return "Can't sign in: no role it can open. Check Roles in their settings."
}

const AMBASSADOR_STEPS = 'Ambassador, 18 or over: tick Ambassador under Roles and add their date of birth. Under 18: delete this login and use Create Ambassador on Admin > Ambassadors, so a parent agrees first.'
export const NO_AMBASSADOR_PROFILE = `Can't sign in: no ambassador profile yet. ${AMBASSADOR_STEPS.replace('Ambassador, 18 or over', '18 or over')}`

/** "No date of birth": an ambassador profile without one, so isMinor() can't tell their age. Staff ask and fill it in. */
export const NO_DOB_LINE = 'No date of birth on file. Ask them and add it with Edit on Admin > Ambassadors.'
export function noDateOfBirth(f: { ambassadorId: string | null; dateOfBirth: Date | null }): boolean {
  return !!f.ambassadorId && !f.dateOfBirth
}
