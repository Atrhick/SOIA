// Server-side only (not 'use server', so nothing here is a public endpoint).
import { minorLinks } from './minor-dm-server'
import { hidesEmails, type Viewer } from './display-name'

/**
 * The viewer for display-name.ts, with "is an ambassador under 18" read from the database (fresh each call).
 * Only ambassadors can be minors; for everyone else this makes no query.
 */
export async function emailViewer(userId: string, role: string): Promise<{ role: string; isMinor: boolean }> {
  if (role !== 'AMBASSADOR') return { role, isMinor: false }
  return { role, isMinor: (await minorLinks([userId])).length > 0 }
}

/** True when this signed-in person must not be shown anyone else's email (parent, or ambassador under 18). */
export async function viewerHidesEmails(user: { id: string; role: string }): Promise<boolean> {
  return hidesEmails(await emailViewer(user.id, user.role))
}

export type { Viewer }
