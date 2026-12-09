/**
 * Reads the activity behind One-A-Day's weekly total (weekly-outreach.ts). Server only, not 'use server':
 * callers check the session first.
 *
 * What counts as one invitation (each counted once):
 * - "I sent it" on Invite, and a social post: OutreachShare kind FIRST, or channel POST (as before).
 * - "Email them for me": each email actually sent also writes an OutreachShare FIRST, so it is already
 *   in the line above (OutreachInvite rows that were skipped or failed don't count).
 * - Someone they added by hand ("Add someone", inviteSource INVITER_ADDED).
 * - A sign-up from their link with no share-kit trail (no ?via= channel and no "Email them for me"
 *   token): they shared the link some other way. Sign-ups WITH a channel or token came from a message
 *   that was already counted when it was sent, so they are not counted twice.
 */
import prisma from '@/lib/prisma'
import { HISTORY_WEEKS, OutreachRole, WeeklyOutreach, computeWeeklyOutreach } from './weekly-outreach'

/** Far enough back for this week plus the history row, with a day to spare for the time zone. */
function lookbackStart(now: Date, weeks: number): Date {
  return new Date(now.getTime() - (weeks + 1) * 7 * 86400_000 - 86400_000)
}

/** Invitation instants per user between `since` and `until`. */
export async function invitationActivity(userIds: string[], since: Date, until: Date): Promise<Map<string, Date[]>> {
  const out = new Map<string, Date[]>(userIds.map((id) => [id, []]))
  if (userIds.length === 0) return out
  const range = { gte: since, lte: until }
  const [shares, prospects] = await Promise.all([
    prisma.outreachShare.findMany({
      where: { userId: { in: userIds }, sentAt: range, OR: [{ kind: 'FIRST' }, { channel: 'POST' }] },
      select: { userId: true, sentAt: true },
    }),
    prisma.prospect.findMany({
      where: {
        invitedById: { in: userIds },
        createdAt: range,
        OR: [{ inviteSource: 'INVITER_ADDED' }, { inviteChannel: null, outreachInviteId: null }],
      },
      select: { invitedById: true, createdAt: true },
    }),
  ])
  for (const s of shares) out.get(s.userId)?.push(s.sentAt)
  for (const p of prospects) out.get(p.invitedById!)?.push(p.createdAt)
  return out
}

/** This week's total for several people, each against the target of their role. */
export async function getWeeklyOutreachFor(people: { userId: string; role: OutreachRole }[], now = new Date(), weeks = HISTORY_WEEKS): Promise<Map<string, WeeklyOutreach>> {
  const ids = Array.from(new Set(people.map((p) => p.userId)))
  const activity = await invitationActivity(ids, lookbackStart(now, weeks), now)
  const out = new Map<string, WeeklyOutreach>()
  for (const p of people) out.set(p.userId, computeWeeklyOutreach(activity.get(p.userId) ?? [], p.role, now, { weeks }))
  return out
}

/** One person's week, for the role of the screen they are on. */
export async function getWeeklyOutreach(userId: string, role: OutreachRole, now = new Date()): Promise<WeeklyOutreach> {
  return (await getWeeklyOutreachFor([{ userId, role }], now)).get(userId)!
}
