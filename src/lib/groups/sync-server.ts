/**
 * Keeps a group's chat and upcoming calendar invites in line with its people (server only, NOT 'use server').
 * People = coach + second adult + current members (+ parents of under-18s) in the chat; second adult + current
 * members on the invites (the coach owns the events). `alsoManaged` = people who held a seat before and may
 * need to leave (an old second adult).
 */
import prisma from '@/lib/prisma'
import { chatUserIds, type AmbLite } from './members'

export const ambSelect = {
  id: true, userId: true, parentUserId: true, dateOfBirth: true,
  parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true,
} as const

/** Ambassador user ids (+ the second adult) who get the calendar invites. */
export function calendarUserIds(ambassadors: AmbLite[], secondAdultUserId: string | null = null): string[] {
  const ids = ambassadors.map((a) => a.userId).filter((x): x is string => !!x)
  if (secondAdultUserId) ids.push(secondAdultUserId)
  return Array.from(new Set(ids))
}

export async function syncGroupMembership(groupId: string, alsoManaged: string[] = []): Promise<void> {
  const group = await prisma.ambassadorGroup.findUniqueOrThrow({
    where: { id: groupId },
    include: {
      coach: { select: { userId: true } },
      members: { include: { ambassador: { select: ambSelect } } },
      sessions: { where: { startsAt: { gte: new Date() } }, select: { calendarEventId: true } },
    },
  })
  const second = group.secondAdultUserId
  const active = group.members.filter((m) => !m.leftAt).map((m) => m.ambassador)
  const want = new Set(chatUserIds(group.coach.userId, active, new Date(), second))
  const wantCal = new Set(calendarUserIds(active, second))
  // Seats we manage: anyone who has ever been a member (or their parent), the second adult, old second adults. Never the coach.
  const managed = new Set(chatUserIds(group.coach.userId, group.members.map((m) => m.ambassador), new Date(), second))
  for (const u of alsoManaged) managed.add(u)
  managed.delete(group.coach.userId)

  await prisma.$transaction(
    async (tx) => {
      if (group.channelId) {
        const channelId = group.channelId
        const removeIds = Array.from(managed).filter((u) => !want.has(u))
        if (removeIds.length) await tx.channelMember.deleteMany({ where: { channelId, userId: { in: removeIds } } })
        await tx.channelMember.createMany({ data: Array.from(want).map((userId) => ({ channelId, userId })), skipDuplicates: true })
      }
      const eventIds = group.sessions.map((s) => s.calendarEventId).filter((x): x is string => !!x)
      if (eventIds.length) {
        const removeCal = Array.from(managed).filter((u) => !wantCal.has(u))
        if (removeCal.length) await tx.eventAttendee.deleteMany({ where: { eventId: { in: eventIds }, userId: { in: removeCal } } })
        const rows = eventIds.flatMap((eventId) => Array.from(wantCal).map((userId) => ({ eventId, userId })))
        if (rows.length) await tx.eventAttendee.createMany({ data: rows, skipDuplicates: true })
      }
    },
    { timeout: 30000 },
  )
}

/**
 * A NOT_CLEAR background check: take this person out as second adult of every group straight away (chat and
 * future invites), and tell every admin with the group names. The groups carry on. Returns the group names.
 */
export async function dropNotClearSecondAdult(userId: string, personName: string): Promise<string[]> {
  const groups = await prisma.ambassadorGroup.findMany({ where: { secondAdultUserId: userId }, select: { id: true, name: true, coachId: true } })
  if (!groups.length) return []
  for (const g of groups) {
    const r = await prisma.ambassadorGroup.updateMany({ where: { id: g.id, secondAdultUserId: userId }, data: { secondAdultUserId: null } })
    if (r.count) await syncGroupMembership(g.id, [userId])
  }
  const names = groups.map((g) => g.name)
  const admins = await prisma.user.findMany({ where: { OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }], status: 'ACTIVE' }, select: { id: true } })
  if (admins.length) {
    const message = `${personName} was the second adult in ${names.length === 1 ? 'this group' : `these ${names.length} groups`}: ${names.join(', ')}. Their background check was recorded as not clear, so we took them out of ${names.length === 1 ? 'its' : 'each'} chat and future meetings. The ${names.length === 1 ? 'group carries' : 'groups carry'} on. Please choose a new second adult.`
    await prisma.adminNotification.createMany({
      data: admins.map((a) => ({ userId: a.id, type: 'COACH_PATH' as const, title: 'Second adult removed', message, entityType: 'AmbassadorGroup', entityId: groups[0].id, actionUrl: '/admin/coach-path' })),
    })
  }
  return names
}
