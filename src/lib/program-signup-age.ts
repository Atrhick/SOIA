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
  "If you're under 18, a parent or guardian signs you up. Ask them to open this page and choose 'My child or children'."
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

/**
 * A sign-up for an address that already has a lead on this program (QA 2026-12-27):
 * - ALREADY_REGISTERED: an adult or confirmed lead. Nothing changes and no link is given out.
 * - ADULT_REPLACES: a child sign-up is still waiting and this is an adult "Myself" (18+): it replaces the waiting
 *   one (new token, children cleared, old confirm link dead), so nobody can block an adult with a child sign-up.
 * - RESTART: still waiting but the 14 days are over: new token, clock restarts, newest details, new email.
 * - UPDATE_AND_RESEND: still waiting: save the newest details; resend the same link (the email is rate limited).
 * An under-18 "Myself" never gets here (it is refused before any lookup), so it changes nothing.
 */
export type ExistingLeadStep = 'ALREADY_REGISTERED' | 'ADULT_REPLACES' | 'RESTART' | 'UPDATE_AND_RESEND'
export function stepForExistingLead(
  lead: { audience: string | null; guardianConfirmedAt: Date | null; registeredAt: Date },
  newAudience: string,
  now = new Date(),
): ExistingLeadStep {
  if (!leadAwaitingParent(lead)) return 'ALREADY_REGISTERED'
  if (newAudience === 'SELF') return 'ADULT_REPLACES'
  return confirmStillValid(lead.registeredAt, now) ? 'UPDATE_AND_RESEND' : 'RESTART'
}
