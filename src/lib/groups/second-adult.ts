/**
 * The second adult in a weekly group (coach path part 3). Pure rules, tested in second-adult.test.ts.
 * Approved plan: "Two adults, in every meeting and every chat with under-18s"; a new coach's first group is
 * "beside a coach who has done it before". The second adult is a Ready coach or an admin, never the group's
 * own coach. They join the chat and the calendar only: no register, no editing, no ambassador records.
 */

export const SECOND_ADULT_NEEDED = 'Choose a second adult for this group.'
export const SECOND_ADULT_FIRST = 'Choose a second adult first. Anyone under 18 always has two adults in their group.'
/** The coach is never told why (login off, background check): only what to do. */
export const SECOND_ADULT_CANT_HELP = "Your group's second adult can't help right now. Ask our team to choose a new one, then add anyone under 18."
export const SECOND_ADULT_NOT_ALLOWED = 'That person can’t be the second adult. Choose a Ready coach or someone from the admin team.'

/**
 * Required for a coach's first group (no group before, archived ones included) and for any new group with an
 * under-18 in it when it's created. Optional for other new groups. Existing groups carry on unchanged.
 */
export function secondAdultRequired(f: { hadGroupBefore: boolean; anyUnder18: boolean }): boolean {
  return !f.hadGroupBefore || f.anyUnder18
}

export interface SecondAdultCandidate {
  userId: string
  active: boolean
  isAdmin: boolean
  /** A coach who is Ready (readyAt set and a CLEAR check: READY_COACH_WHERE). */
  readyCoach: boolean
  /** Their background check is NOT_CLEAR (as a coach). Always refused, admin or not. */
  notClear: boolean
}

/** Why this person can't be the second adult of a group run by `groupCoachUserId` (null = they can). */
export function secondAdultProblem(c: SecondAdultCandidate | null, groupCoachUserId: string): string | null {
  if (!c || !c.active || c.notClear) return SECOND_ADULT_NOT_ALLOWED
  if (c.userId === groupCoachUserId) return SECOND_ADULT_NOT_ALLOWED
  if (!c.isAdmin && !c.readyCoach) return SECOND_ADULT_NOT_ALLOWED
  return null
}

/** "Led by Casey Coach with Sam Second" (or just the coach), for ambassadors and parents. */
export function groupAdultsLine(coachName: string | null, secondAdultName: string | null): string | null {
  if (!coachName && !secondAdultName) return null
  if (!secondAdultName) return `Led by ${coachName}`
  if (!coachName) return `With ${secondAdultName}`
  return `Led by ${coachName} with ${secondAdultName}`
}

/**
 * Does the group's second adult still cover it? No when there is none, their login is off, or their check is
 * NOT_CLEAR. Returns null when covered, else the reason staff see.
 */
export function secondAdultGap(s: { name: string | null; active: boolean; notClear: boolean } | null): string | null {
  if (!s) return 'No second adult'
  if (s.notClear) return `${s.name ?? 'The second adult'}'s background check is not clear`
  if (!s.active) return `${s.name ?? 'The second adult'}'s login is off`
  return null
}

/**
 * Adding people to a group, or bringing an archived group back: refused while it has an under-18 (after the
 * change) and no second adult. Current members of existing groups carry on: this only runs on those two actions.
 */
export function under18NeedsSecond(f: { anyUnder18: boolean; second: 'NONE' | 'CANT_HELP' | 'OK' }): string | null {
  if (!f.anyUnder18 || f.second === 'OK') return null
  return f.second === 'NONE' ? SECOND_ADULT_FIRST : SECOND_ADULT_CANT_HELP
}
