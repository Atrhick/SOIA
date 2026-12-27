/**
 * Keeps a group's chat and upcoming calendar invites in line with its people (server only, NOT 'use server').
 * People = coach + second adult + current members (+ parents of under-18s) in the chat; second adult + current
 * members on the invites (the coach owns the events). `alsoManaged` = people who held a seat before and may
 * need to leave (an old second adult).
 */
import type { Prisma } from '@prisma/client'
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

type Tx = Prisma.TransactionClient

/** The same as syncGroupMembership, inside a transaction the caller already holds (reads and writes on `tx`). */
export async function syncGroupMembershipTx(tx: Tx, groupId: string, alsoManaged: string[] = []): Promise<void> {
  const group = await tx.ambassadorGroup.findUniqueOrThrow({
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
}

export async function syncGroupMembership(groupId: string, alsoManaged: string[] = []): Promise<void> {
  await prisma.$transaction((tx) => syncGroupMembershipTx(tx, groupId, alsoManaged), { timeout: 30000 })
}

/**
 * Change the second adult and their seats in ONE transaction: if the chat or invite update fails, nothing is
 * saved, so the old person can't be left in the chat with the group no longer naming them. `expected` = the
 * value read before (a conditional update, so two admins can't overwrite each other). Returns false if it
 * changed meanwhile.
 */
export async function changeSecondAdult(groupId: string, expected: string | null, next: string | null): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const r = await tx.ambassadorGroup.updateMany({ where: { id: groupId, secondAdultUserId: expected }, data: { secondAdultUserId: next, secondAdultSince: next ? new Date() : null } })
    if (!r.count) return false
    await syncGroupMembershipTx(tx, groupId, expected ? [expected] : [])
    return true
  }, { timeout: 30000 })
}

/**
 * A NOT_CLEAR background check: take this person out as second adult of every group straight away (chat and
 * future invites), each group on its own so one failure doesn't stop the rest, and ALWAYS tell every admin with
 * the group names (and any group we couldn't fix, to do by hand). The groups carry on.
 */
export async function dropNotClearSecondAdult(userId: string, personName: string): Promise<{ removed: string[]; failed: string[] }> {
  const groups = await prisma.ambassadorGroup.findMany({ where: { secondAdultUserId: userId }, select: { id: true, name: true } })
  const removed: string[] = []
  const failed: string[] = []
  for (const g of groups) {
    try {
      await changeSecondAdult(g.id, userId, null)
      removed.push(g.name)
    } catch (e) {
      console.error('[SECOND-ADULT] not-clear removal failed', g.id, e)
      failed.push(g.name)
    }
  }
  if (!groups.length) return { removed, failed }
  const admins = await prisma.user.findMany({ where: { OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }], status: 'ACTIVE' }, select: { id: true } })
  if (admins.length) {
    await prisma.adminNotification.createMany({
      data: admins.map((a) => ({ userId: a.id, type: 'COACH_PATH' as const, title: 'Second adult removed', message: notClearNotice(personName, removed, failed), entityType: 'AmbassadorGroup', entityId: groups[0].id, actionUrl: '/admin/coach-path' })),
    }).catch((e) => console.error('[SECOND-ADULT] admin notice failed', e))
  }
  return { removed, failed }
}

/** The admin notice after a NOT_CLEAR check took someone out as second adult. */
export function notClearNotice(personName: string, removed: string[], failed: string[]): string {
  const parts: string[] = [`${personName}'s background check was recorded as not clear.`]
  if (removed.length) {
    parts.push(`We took them out as second adult of ${removed.length === 1 ? 'this group' : `these ${removed.length} groups`}, including the chat and future meetings: ${removed.join(', ')}. The ${removed.length === 1 ? 'group carries' : 'groups carry'} on. Please choose a new second adult.`)
  }
  if (failed.length) parts.push(failedLine(failed))
  return parts.join(' ')
}

/** "We couldn't take them out of <group>. Remove them by hand now." */
export function failedLine(failed: string[]): string {
  return `We couldn't take them out of ${failed.join(', ')}. Remove them by hand now.`
}
