import prisma from '@/lib/prisma'

/** Pause (Release 3): shown instead of the Join link. Never says why or that the coach is paused. */
export const MEETINGS_ON_HOLD_LINE = 'Meetings are on hold for now. The team will be in touch.'

/**
 * A group whose coach is paused has its meetings on hold for members, parents, the second adult and the coach:
 * the link (and place) is replaced by MEETINGS_ON_HOLD_LINE. Admins still see the link. Nothing is cancelled,
 * and it all comes back when the pause ends.
 */
export async function groupOnHold(coachProfileId: string): Promise<boolean> {
  return (await prisma.coachPath.count({ where: { coachId: coachProfileId, pausedAt: { not: null } } })) > 0
}
