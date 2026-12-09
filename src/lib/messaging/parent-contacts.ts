/**
 * Safeguarding rule for parents: a parent may start a private conversation only with the coach of their own
 * linked child (Ambassador.parentUserId = the parent, then that ambassador's coach's login) or with someone on
 * the admin team (an active ADMIN login). Never with another coach, another ambassador, or their own child.
 * Pure functions only, tested in parent-contacts.test.ts; the database side is parentContacts() in
 * parent-contacts-server.ts.
 */

export type ParentChildLink = {
  /** The child's own login (Ambassador.userId), if any. */
  childUserId: string | null
  /** The login of the child's coach (CoachProfile.userId), if the child has a coach. */
  coachUserId: string | null
}

export type MessageTarget = {
  id: string
  role: string
  status: string
}

export const PARENT_MESSAGE_REFUSED =
  "You can message your child's coach or the admin team. Please choose one of them."

/** Logins of the coaches of this parent's children (no duplicates, no blanks). */
export function childCoachIds(children: ParentChildLink[]): string[] {
  return Array.from(new Set(children.map((c) => c.coachUserId).filter((id): id is string => !!id)))
}

/** Whether a parent with these children may start a private conversation with `target`. */
export function parentMayMessage(parentUserId: string, children: ParentChildLink[], target: MessageTarget): boolean {
  if (target.id === parentUserId) return false
  if (target.status !== 'ACTIVE') return false
  // Never their own child alone (the coach or admin conversations are where they talk about the child).
  if (children.some((c) => c.childUserId && c.childUserId === target.id)) return false
  if (childCoachIds(children).includes(target.id)) return true
  return target.role === 'ADMIN'
}
