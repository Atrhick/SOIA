/**
 * How a person is named in direct messages. A parent never sees anyone's email: a person with no name shows
 * as "Admin team" (admins and sub-admins) or "Team member". Everyone else keeps the old fallback to the email.
 * Pure, tested in display-name.test.ts.
 */

type Named = { firstName: string | null; lastName: string | null } | null | undefined

export type DmPerson = {
  email: string
  role: string
  coachProfile?: Named
  ambassadorProfile?: Named
  associateProfile?: Named
  discoveryHost?: { displayName: string | null } | null
}

export const ADMIN_TEAM_LABEL = 'Admin team'

/** First + last name from the first profile that has one, then the discovery-host name, else ''. */
export function profileName(u: DmPerson): string {
  for (const p of [u.coachProfile, u.ambassadorProfile, u.associateProfile]) {
    const full = p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : ''
    if (full) return full
  }
  return u.discoveryHost?.displayName?.trim() || ''
}

/** True when the viewer must never be shown someone else's email. */
export const hidesEmails = (viewerRole: string) => viewerRole === 'PARENT'

export function dmDisplayName(u: DmPerson, viewerRole: string): string {
  const name = profileName(u)
  if (name) return name
  if (!hidesEmails(viewerRole)) return u.email
  return u.role === 'ADMIN' || u.role === 'SUB_ADMIN' ? ADMIN_TEAM_LABEL : 'Team member'
}

/** The email to send to the browser: none for viewers who must not see it (except their own). */
export function dmEmail(u: { email: string }, viewerRole: string, isSelf: boolean): string {
  return hidesEmails(viewerRole) && !isSelf ? '' : u.email
}
