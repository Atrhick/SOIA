/**
 * Who may read which knowledge base articles. The role always comes from the signed-in session (the CURRENT
 * view, so an admin viewing as a coach sees what that coach sees), never from anything the browser sends.
 * Admins: everything (drafts and archived too). Anyone else: PUBLISHED articles whose allowedRoles include
 * their role. Pure functions, tested in access.test.ts.
 */

export const KB_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const
export type KBStatus = (typeof KB_STATUSES)[number]

export const isKbAdmin = (role: string) => role === 'ADMIN'

/** The article filter a viewer is limited to ({} = no limit, admins only). */
export function articleScope(role: string): { status?: KBStatus; allowedRoles?: { has: string } } {
  if (isKbAdmin(role)) return {}
  return { status: 'PUBLISHED', allowedRoles: { has: role } }
}

/** The category filter a viewer is limited to. */
export function categoryScope(role: string): { allowedRoles?: { has: string } } {
  return isKbAdmin(role) ? {} : { allowedRoles: { has: role } }
}

/**
 * The status filter to use for a list request. Only admins may choose a status; for anyone else a requested
 * status is ignored and the scope's PUBLISHED applies.
 */
export function requestedStatus(role: string, status: unknown): KBStatus | undefined {
  if (!isKbAdmin(role)) return undefined
  return KB_STATUSES.find((s) => s === status)
}

/** Whether this viewer may open this article. */
export function canReadArticle(role: string, a: { status: string; allowedRoles: string[] }): boolean {
  if (isKbAdmin(role)) return true
  return a.status === 'PUBLISHED' && a.allowedRoles.includes(role)
}

/** Whether this viewer may open this category. */
export function canReadCategory(role: string, c: { allowedRoles: string[] }): boolean {
  return isKbAdmin(role) || c.allowedRoles.includes(role)
}
