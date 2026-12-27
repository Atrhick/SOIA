import { auth } from '@/lib/auth'
import { pausedCoachLine } from './server'

/**
 * Pause (Release 3): THE check for every action a paused coach may not use (anything that reaches another person
 * or changes how, when or where they meet). Returns the neutral line, or null.
 *
 * Every exported server action is listed in `pause-policy.ts`; its test fails if an action is missing, or if one
 * marked "blocked" doesn't call this (directly or through a guard listed there).
 *
 * Admin and sub-admin views are never paused, so an admin who is also a coach keeps their admin work; in their
 * coach view they are paused like anyone else. Not signed in: null (the action's own check answers).
 */
export async function refuseIfPaused(): Promise<string | null> {
  const session = await auth()
  return pausedRefusalFor(session?.user)
}

export async function pausedRefusalFor(user: { id: string; role: string } | null | undefined): Promise<string | null> {
  if (!user?.id) return null
  if (user.role === 'ADMIN' || user.role === 'SUB_ADMIN') return null
  return pausedCoachLine(user.id)
}
