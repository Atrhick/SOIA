// Server-side only (not 'use server', so nothing here is a public endpoint).
import { prisma } from '@/lib/prisma'
import { isMinor } from './guardians'
import { directThreadAllowed, type MinorLink } from './minor-dm'

/** The under-18 ambassadors among these logins, each with their coach's login as it is in the database now. */
export async function minorLinks(userIds: string[]): Promise<MinorLink[]> {
  const ids = Array.from(new Set(userIds))
  if (ids.length === 0) return []
  const ambassadors = await prisma.ambassador.findMany({
    where: { userId: { in: ids } },
    select: {
      userId: true,
      dateOfBirth: true,
      parentUserId: true,
      parentFirstName: true,
      parentLastName: true,
      parentEmail: true,
      parentPhone: true,
      coach: { select: { userId: true } },
    },
  })
  return ambassadors
    .filter((a): a is typeof a & { userId: string } => !!a.userId)
    .filter((a) => isMinor(a))
    .map((a) => ({ userId: a.userId, coachUserId: a.coach?.userId ?? null, parentUserId: a.parentUserId }))
}

/** Which of these logins are active admins (main role or an extra role). */
export async function activeAdminIds(userIds: string[]): Promise<Set<string>> {
  const ids = Array.from(new Set(userIds))
  if (ids.length === 0) return new Set()
  const admins = await prisma.user.findMany({
    where: { id: { in: ids }, status: 'ACTIVE', OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }] },
    select: { id: true },
  })
  return new Set(admins.map((a) => a.id))
}

/** Is a private conversation with exactly these members allowed under the minor rule? Checked against the DB every time. */
export async function minorThreadAllowed(memberIds: string[]): Promise<boolean> {
  const minors = await minorLinks(memberIds)
  if (minors.length === 0) return true
  return directThreadAllowed(memberIds, minors, await activeAdminIds(memberIds))
}

/** For a direct-message conversation: may new messages go into it? Other channel types are not affected. */
export async function directThreadOpen(channelId: string): Promise<boolean> {
  const channel = await prisma.collaborationChannel.findUnique({
    where: { id: channelId },
    select: { type: true, members: { select: { userId: true } } },
  })
  if (!channel || channel.type !== 'DIRECT_MESSAGE') return true
  return minorThreadAllowed(channel.members.map((m) => m.userId))
}
