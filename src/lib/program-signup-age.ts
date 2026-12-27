/**
 * Program page (/p/[slug]) sign-up safeguards (QA 2026-12-27). Pure, tested in program-signup-age.test.ts.
 * - "Myself": the age range comes first. Under 18 saves nothing: a parent or guardian signs them up.
 * - Child sign-ups: a tick isn't proof, so the parent's email gets a "tap to continue" link before the private
 *   page or meeting link opens, and before anything reaches the coach.
 */
export const SELF_AGE_RANGES = [
  { value: 'UNDER_18', label: 'Under 18' },
  { value: 'AGE_18_24', label: '18–24' },
  { value: 'AGE_25_55', label: '25–55' },
  { value: 'AGE_56_PLUS', label: '56+' },
] as const
export type SelfAgeRange = (typeof SELF_AGE_RANGES)[number]['value']

export const UNDER_18_SELF =
  "If you're under 18, a parent or guardian signs you up. Ask them to open this page and choose 'My child'."
export const AGE_NEEDED = 'Please choose your age.'

/** Days a parent's "tap to continue" link works. */
export const CONFIRM_DAYS = 14

/**
 * A lead that is still waiting for the parent's tap: a child sign-up with no guardianConfirmedAt.
 * Leads from before (child ones got guardianConfirmedAt when made) and adult ones are never waiting.
 */
export function leadAwaitingParent(l: { audience: string | null; guardianConfirmedAt: Date | null }): boolean {
  return (l.audience === 'CHILDREN' || l.audience === 'BOTH') && !l.guardianConfirmedAt
}

/** Prisma filter: leads the owner may see (adult, or a parent has tapped the link). */
export const VISIBLE_LEAD_WHERE = {
  OR: [{ audience: null }, { audience: 'SELF' as const }, { guardianConfirmedAt: { not: null } }],
}

export function confirmStillValid(registeredAt: Date, now = new Date()): boolean {
  return now.getTime() - registeredAt.getTime() <= CONFIRM_DAYS * 24 * 60 * 60 * 1000
}
