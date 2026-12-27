/**
 * The second adult in a weekly group (coach path part 3). Pure rules, tested in second-adult.test.ts.
 * Approved plan: "Two adults, in every meeting and every chat with under-18s"; a new coach's first group is
 * "beside a coach who has done it before". The second adult is a Ready coach or an admin, never the group's
 * own coach. They join the chat and the calendar only: no register, no editing, no ambassador records.
 */

export const SECOND_ADULT_NEEDED = 'Choose a second adult for this group.'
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
}

/** Why this person can't be the second adult of a group run by `groupCoachUserId` (null = they can). */
export function secondAdultProblem(c: SecondAdultCandidate | null, groupCoachUserId: string): string | null {
  if (!c || !c.active) return SECOND_ADULT_NOT_ALLOWED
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
