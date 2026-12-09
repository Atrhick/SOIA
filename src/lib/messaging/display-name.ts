/**
 * How a person is named to someone else, and when their email may be shown.
 *
 * Safeguarding rule (2026-12-09): a viewer who is an ambassador under 18, or a PARENT, never sees another
 * person's email anywhere (an email is a way to reach someone off the platform). For them a person with no name
 * shows as "Admin team" (admins and sub-admins) or "Team member"; their own email is fine.
 * Other adults (coaches, adult ambassadors, associates) see a nameless admin as "Admin team" too; only admins
 * still see the email fallback. Pure, tested in display-name.test.ts; the database side (is this viewer a minor?)
 * is email-privacy-server.ts.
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

/** Who is looking. A bare role string means "not known to be a minor" (kept for older callers). */
export type Viewer = string | { role: string; isMinor?: boolean }

export const ADMIN_TEAM_LABEL = 'Admin team'
export const TEAM_MEMBER_LABEL = 'Team member'

const roleOf = (v: Viewer) => (typeof v === 'string' ? v : v.role)
const isAdminRole = (role: string) => role === 'ADMIN' || role === 'SUB_ADMIN'

/** First + last name from the first profile that has one, then the discovery-host name, else ''. */
export function profileName(u: DmPerson): string {
  for (const p of [u.coachProfile, u.ambassadorProfile, u.associateProfile]) {
    const full = p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : ''
    if (full) return full
  }
  return u.discoveryHost?.displayName?.trim() || ''
}

/** True when the viewer must never be shown someone else's email: a parent, or an ambassador under 18. */
export function hidesEmails(viewer: Viewer): boolean {
  if (roleOf(viewer) === 'PARENT') return true
  return typeof viewer !== 'string' && !!viewer.isMinor
}

export function dmDisplayName(u: DmPerson, viewer: Viewer): string {
  const name = profileName(u)
  if (name) return name
  if (hidesEmails(viewer)) return isAdminRole(u.role) ? ADMIN_TEAM_LABEL : TEAM_MEMBER_LABEL
  // Adults who are not admins see the admin team, not a staff login.
  if (isAdminRole(u.role) && !isAdminRole(roleOf(viewer))) return ADMIN_TEAM_LABEL
  return u.email
}

/** The email to send to the browser: none for viewers who must not see it (except their own). */
export function dmEmail(u: { email: string }, viewer: Viewer, isSelf: boolean): string {
  return hidesEmails(viewer) && !isSelf ? '' : u.email
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g

/**
 * Email addresses in `text` other than the viewer's own (case-insensitive), each listed once, lowercased.
 * Used by the QA scan (scripts/qa/email-scan.mjs keeps a copy of the same pattern).
 */
export function foreignEmails(text: string, ownEmail: string, allowed: readonly RegExp[] = []): string[] {
  const own = ownEmail.trim().toLowerCase()
  const found = new Set<string>()
  for (const m of Array.from(text.matchAll(EMAIL_RE))) {
    const e = m[0].toLowerCase()
    if (e === own || allowed.some((r) => r.test(e))) continue
    found.add(e)
  }
  return Array.from(found)
}
