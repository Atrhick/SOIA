/**
 * Event plans P3-14: coaches create and run events (docs/conference-planning/SPEC.md P3-14). Pure: no database.
 * Tested in coach-events.test.ts; the database side is coach-events-server.ts.
 *
 * Written by FOUNDATION (step 0) so GUESTS and DESK can call signupApprovalState / minorsAllowedError at once;
 * owned by COACH-EVENTS after step 0 (it may add to this file, but not change these signatures).
 *
 * - A "coach event" is an Event with coachUserId set. Older events and admin-made events are organization events.
 * - A coach event's public sign-up page needs an admin's approval (EventPlan.signupApprovedAt).
 * - An approved safeguarding lead is an adult who is an admin or whom an admin has approved
 *   (User.safeguardingLeadApprovedAt). On a coach event, and whenever someone who isn't an admin picks the lead,
 *   only an approved lead can be chosen. On an organization event, a lead an admin already picked still counts.
 */
import type { SignupApprovalValue } from './types'

export const SAFEGUARDING_LEAD_NOT_APPROVED =
  'The safeguarding lead must be an admin, or someone an admin has approved as a safeguarding lead. Ask an admin.'
export const MINORS_NEED_SAFEGUARDING_LEAD =
  'This event needs a safeguarding lead before anyone under 18 can join or sign up.'
export const MINORS_NEED_APPROVED_LEAD =
  "This event's safeguarding lead hasn't been approved by an admin yet, so no one under 18 can join or sign up."
export const SAFEGUARDING_LEAD_MINOR = 'The safeguarding lead must be an adult.'

export type SafeguardingCandidate = { isAdmin: boolean; approvedAt: Date | string | null; isMinor: boolean }

/** Is this a coach's event (not an organization one)? */
export function isCoachEvent(event: { coachUserId: string | null | undefined }): boolean {
  return !!event.coachUserId
}

/** The approval state of a plan's public sign-up page. */
export function signupApprovalState(input: { coachEvent: boolean; signupApprovedAt: Date | string | null }): SignupApprovalValue {
  if (!input.coachEvent) return 'NOT_NEEDED'
  return input.signupApprovedAt ? 'APPROVED' : 'WAITING'
}

/** The public page takes sign-ups only when open and not waiting for approval. "Coming soon" when open but waiting. */
export function publicSignupState(input: { open: boolean; approval: SignupApprovalValue }): 'OPEN' | 'COMING_SOON' | 'CLOSED' {
  if (!input.open) return 'CLOSED'
  return input.approval === 'WAITING' ? 'COMING_SOON' : 'OPEN'
}

/** An adult who is an admin or has an admin's approval. */
export function isApprovedSafeguardingLead(p: SafeguardingCandidate): boolean {
  if (p.isMinor) return false
  return p.isAdmin || !!p.approvedAt
}

/**
 * Can `candidate` be named safeguarding lead? Error text or null. Approval is needed on a coach event, and
 * whenever the person choosing isn't an admin (so a coach can never name themselves without approval).
 */
export function checkSafeguardingLeadChoice(input: { candidate: SafeguardingCandidate; coachEvent: boolean; setterIsAdmin: boolean }): string | null {
  if (input.candidate.isMinor) return SAFEGUARDING_LEAD_MINOR
  if ((input.coachEvent || !input.setterIsAdmin) && !isApprovedSafeguardingLead(input.candidate)) return SAFEGUARDING_LEAD_NOT_APPROVED
  return null
}

/**
 * May an under-18 join a team on this plan or be added as a guest (sign-up, hand-add, upload, walk-up)?
 * Error text or null. Every plan needs a safeguarding lead; a coach event needs an approved one.
 */
export function minorsAllowedError(input: { safeguardingLead: SafeguardingCandidate | null; coachEvent: boolean }): string | null {
  if (!input.safeguardingLead) return MINORS_NEED_SAFEGUARDING_LEAD
  if (input.safeguardingLead.isMinor) return MINORS_NEED_SAFEGUARDING_LEAD
  if (input.coachEvent && !isApprovedSafeguardingLead(input.safeguardingLead)) return MINORS_NEED_APPROVED_LEAD
  return null
}

/** Only admins and coaches create events; ambassadors never do. Coaches only when "Available to Coaches" is on. */
export function canCreateEvents(input: { isAdmin: boolean; isCoach: boolean; coachEventsOn: boolean }): boolean {
  if (input.isAdmin) return true
  return input.isCoach && input.coachEventsOn
}

/** May this viewer make a plan for this event? Admins: any event. A coach: only their own event. */
export function canPlanEvent(input: { isAdmin: boolean; isCoach: boolean; viewerId: string; coachUserId: string | null; coachEventsOn: boolean }): boolean {
  if (input.isAdmin) return true
  return input.isCoach && input.coachEventsOn && !!input.coachUserId && input.coachUserId === input.viewerId
}

// ---------- Added by COACH-EVENTS (step 1) ----------

export const NOT_COACH_PEOPLE =
  "On a coach's event, choose from the coach's own ambassadors, other coaches or admins (or someone already on the plan)."

/**
 * Event lists for coaches (/coach/events, the upcoming events on /coach): organization events show to every
 * coach; a coach event shows only to its own coach and to people on its plan. Never to other coaches.
 */
export function coachEventVisibleTo(input: {
  event: { coachUserId: string | null; planPeopleIds?: readonly string[] | null }
  viewerId: string
}): boolean {
  const { event, viewerId } = input
  if (!event.coachUserId) return true
  if (event.coachUserId === viewerId) return true
  return !!event.planPeopleIds?.includes(viewerId)
}

/**
 * A coach's own people (P3-14 "Plan"): the coach, their approved ambassadors (user ids), other active coaches and
 * active admins. Feeds every lead, member and supervisor picker on a coach event, and the server checks.
 */
export function coachPeopleFrom(input: {
  coachUserId: string
  ambassadorUserIds: readonly (string | null)[]
  coachUserIds: readonly string[]
  adminUserIds: readonly string[]
}): Set<string> {
  const ids = new Set<string>([input.coachUserId])
  for (const id of [...input.ambassadorUserIds, ...input.coachUserIds, ...input.adminUserIds]) if (id) ids.add(id)
  return ids
}

/** Keep only the people a coach may pick (their own people, plus anyone already on the plan). */
export function filterToCoachPeople<T extends { id: string }>(people: readonly T[], allowed: ReadonlySet<string>, alsoAllowed: readonly string[] = []): T[] {
  const extra = new Set(alsoAllowed)
  return people.filter((p) => allowed.has(p.id) || extra.has(p.id))
}

/** Server check for a coach event: every id must be one of the coach's people or already on the plan. Error text or null. */
export function coachPeopleError(ids: readonly (string | null | undefined)[], allowed: ReadonlySet<string>, alsoAllowed: readonly string[] = []): string | null {
  const extra = new Set(alsoAllowed)
  for (const id of ids) {
    if (!id) continue
    if (!allowed.has(id) && !extra.has(id)) return NOT_COACH_PEOPLE
  }
  return null
}
