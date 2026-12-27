// Server-side only (not 'use server', so nothing here is a public endpoint).
import { pausedRefusalFor } from '@/lib/coach-path/paused'
import { minorLinks } from './minor-dm-server'
import { hidesEmails, type MinorSubjects, type Viewer } from './display-name'

/**
 * The viewer for display-name.ts, with "is an ambassador under 18" read from the database (fresh each call).
 * Only ambassadors can be minors; for everyone else this makes no query.
 */
export async function emailViewer(userId: string, role: string): Promise<{ id: string; role: string; isMinor: boolean; paused: boolean }> {
  // Pause (Release 3): a paused coach is shown nobody else's email (DMs, the people picker, @mentions, My team, leads).
  const paused = role === 'COACH' && !!(await pausedRefusalFor({ id: userId, role }))
  if (role !== 'AMBASSADOR') return { id: userId, role, isMinor: false, paused }
  return { id: userId, role, isMinor: (await minorLinks([userId])).length > 0, paused }
}

/**
 * The under-18 ambassadors among these logins, each with their current coach's user id (read fresh), for
 * dmEmail: a minor's email goes only to admins and that coach.
 */
export async function minorEmailSubjects(userIds: string[]): Promise<MinorSubjects> {
  return new Map((await minorLinks(userIds)).map((m) => [m.userId, m.coachUserId]))
}

/** True when this signed-in person must not be shown anyone else's email (parent, or ambassador under 18). */
export async function viewerHidesEmails(user: { id: string; role: string }): Promise<boolean> {
  return hidesEmails(await emailViewer(user.id, user.role))
}

export type { Viewer }
