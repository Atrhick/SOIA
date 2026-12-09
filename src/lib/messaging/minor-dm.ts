/**
 * The owner's rule (2026-12-09): a private (direct) conversation with an ambassador under 18 is open only to
 * their CURRENT coach and ACTIVE admins. Their own parent may be in it too: the guardian rule (guardians.ts)
 * adds the parent to every private conversation a minor has with an adult. Anyone else is refused, both when the
 * conversation is started and on every message sent into an existing one. Channels and groups are not covered.
 * Pure functions only (tested in minor-dm.test.ts); the database side is minor-dm-server.ts.
 */

export type MinorLink = {
  /** The minor's login (Ambassador.userId). */
  userId: string
  /** The login of their coach right now (Ambassador.coachId -> CoachProfile.userId), read fresh each request. */
  coachUserId: string | null
  parentUserId: string | null
}

export const MINOR_DM_REFUSED =
  'Private messages with this ambassador are open only to their coach and the admin team.'
export const MINOR_DM_OFF = 'Messages with this person are turned off'

/** May `otherId` be in a private conversation with this minor? */
export function minorMayTalkWith(minor: MinorLink, otherId: string, activeAdminIds: ReadonlySet<string>): boolean {
  if (otherId === minor.userId) return true
  if (minor.coachUserId && otherId === minor.coachUserId) return true
  if (minor.parentUserId && otherId === minor.parentUserId) return true
  return activeAdminIds.has(otherId)
}

/**
 * Is a private conversation with these members allowed? Every minor in it may only be with their own coach,
 * active admins and their own parent. A conversation with no minor in it is not affected.
 */
export function directThreadAllowed(
  memberIds: readonly string[],
  minors: readonly MinorLink[],
  activeAdminIds: ReadonlySet<string>
): boolean {
  const members = Array.from(new Set(memberIds))
  return minors
    .filter((m) => members.includes(m.userId))
    .every((minor) => members.every((id) => minorMayTalkWith(minor, id, activeAdminIds)))
}
