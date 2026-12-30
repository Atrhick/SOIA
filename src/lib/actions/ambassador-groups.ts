'use server'

import { afterAttendance } from '@/lib/ambassador-checklist/server'
import { refuseIfPaused } from '@/lib/coach-path/paused'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { buildWeeklySchedule, isValidTimeZone, parseHHMM } from '@/lib/groups/schedule'
import { chatUserIds } from '@/lib/groups/members'
import { ambSelect, calendarUserIds, changeSecondAdult, syncGroupMembership } from '@/lib/groups/sync-server'
import { notifySecondAdult } from '@/lib/groups/second-adult-notify'
import { checkSecondAdult, coachHadGroup, secondAdultCover } from '@/lib/groups/second-adult-server'
import { SECOND_ADULT_NEEDED, secondAdultRequired, under18NeedsSecond } from '@/lib/groups/second-adult'
import { isMinor } from '@/lib/messaging/guardians'
import { coachMayRunGroups } from '@/lib/coach-path/server'
import { GROUPS_ON_HOLD_ADMIN, GROUPS_ON_HOLD_COACH } from '@/lib/coach-path/core'

type Result<T = object> = ({ success: true } & T) | { error: string }

const groupSchema = z.object({
  name: z.string().trim().min(1, 'Give the group a name').max(100),
  meetingWeekday: z.coerce.number().int().min(0).max(6),
  meetingTime: z.string().refine((s) => parseHHMM(s) !== null, 'Time must look like 18:00'),
  timezone: z.string().refine(isValidTimeZone, 'Pick a real time zone'),
  durationMin: z.coerce.number().int().min(15).max(240).default(60),
  meetingLink: z.string().trim().url('That meeting link does not look right').max(500).optional().or(z.literal('')),
  location: z.string().trim().max(200).optional().or(z.literal('')),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a start date'),
  weeks: z.coerce.number().int().min(1).max(52).default(8),
})

export type GroupInput = z.input<typeof groupSchema>

function isAdmin(role: string) {
  return role === 'ADMIN' || role === 'SUB_ADMIN'
}

/** Signed-in user who may manage this coach's groups, and the CoachProfile they act for. */
async function getActor(coachIdForAdmin?: string) {
  const session = await auth()
  if (!session?.user) return { error: 'Please sign in again.' }
  const role = session.user.role as string
  if (role === 'COACH') {
    const coach = await prisma.coachProfile.findUnique({ where: { userId: session.user.id }, select: { id: true, userId: true } })
    if (!coach) return { error: 'We could not find your coach profile.' }
    return { session, coachId: coach.id, coachUserId: coach.userId }
  }
  if (isAdmin(role)) {
    if (!coachIdForAdmin) return { error: 'Choose a coach first.' }
    const coach = await prisma.coachProfile.findUnique({ where: { id: coachIdForAdmin }, select: { id: true, userId: true } })
    if (!coach) return { error: 'Coach not found.' }
    return { session, coachId: coach.id, coachUserId: coach.userId }
  }
  return { error: 'You do not have access to groups.' }
}

/** Loads a group and checks the signed-in user may manage it (its coach, or an admin). */
async function getManagedGroup(groupId: string) {
  const session = await auth()
  if (!session?.user) return { error: 'Please sign in again.' }
  const group = await prisma.ambassadorGroup.findUnique({
    where: { id: groupId },
    include: { coach: { select: { id: true, userId: true } } },
  })
  if (!group) return { error: 'Group not found.' }
  const role = session.user.role as string
  if (!isAdmin(role) && !(role === 'COACH' && group.coach.userId === session.user.id)) {
    return { error: 'You do not have access to this group.' }
  }
  return { session, group }
}

function revalidateGroups(groupId?: string) {
  revalidatePath('/coach/groups')
  if (groupId) revalidatePath(`/coach/groups/${groupId}`)
}

function cleanForm(input: GroupInput): { error: string } | { data: z.output<typeof groupSchema> } {
  const parsed = groupSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message || 'Please check the form.' }
  return { data: parsed.data }
}

export async function createGroup(
  input: GroupInput & { ambassadorIds?: string[]; coachId?: string; secondAdultUserId?: string | null },
): Promise<Result<{ groupId: string }>> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const actor = await getActor(input.coachId)
  if ('error' in actor) return { error: actor.error ?? 'Something went wrong.' }
  // Coach path: a coach may group their OWN ambassadors while catching up (checked below); refused after a NOT_CLEAR check.
  if (!(await coachMayRunGroups(actor.coachId))) return { error: actor.session.user.role === 'COACH' ? GROUPS_ON_HOLD_COACH : GROUPS_ON_HOLD_ADMIN }
  const cleaned = cleanForm(input)
  if ('error' in cleaned) return { error: cleaned.error }
  const d = cleaned.data

  const ambassadorIds = Array.from(new Set(input.ambassadorIds || []))
  const ambassadors = ambassadorIds.length
    ? await prisma.ambassador.findMany({ where: { id: { in: ambassadorIds }, coachId: actor.coachId }, select: ambSelect })
    : []
  if (ambassadors.length !== ambassadorIds.length) return { error: 'You can only add your own ambassadors.' }

  // Second adult: required on a coach's first group (archived ones count) and on any new group with an under-18.
  const secondAdultUserId = typeof input.secondAdultUserId === 'string' && input.secondAdultUserId ? input.secondAdultUserId : null
  const needsSecond = secondAdultRequired({
    hadGroupBefore: await coachHadGroup(actor.coachId),
    anyUnder18: ambassadors.some((a) => isMinor({ ...a, userId: a.userId ?? '' })),
  })
  if (needsSecond && !secondAdultUserId) return { error: SECOND_ADULT_NEEDED }
  if (secondAdultUserId) {
    const problem = await checkSecondAdult(secondAdultUserId, actor.coachUserId)
    if (problem) return { error: problem }
  }

  let schedule
  try {
    schedule = buildWeeklySchedule({
      startDate: d.startDate,
      weekday: d.meetingWeekday,
      time: d.meetingTime,
      timezone: d.timezone,
      durationMin: d.durationMin,
      weeks: d.weeks,
    })
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not work out the meeting dates.' }
  }

  try {
    const groupId = await prisma.$transaction(
      async (tx) => {
        const channel = await tx.collaborationChannel.create({
          data: {
            type: 'CHANNEL',
            name: d.name,
            description: 'Group chat for your weekly NowTRANSFORMED group',
            isPrivate: true,
            createdById: actor.session.user.id,
            allowedRoles: [],
            defaultMeetingLink: d.meetingLink || null,
            members: { create: chatUserIds(actor.coachUserId, ambassadors, new Date(), secondAdultUserId).map((userId) => ({ userId })) },
          },
        })
        const group = await tx.ambassadorGroup.create({
          data: {
            coachId: actor.coachId,
            name: d.name,
            meetingWeekday: d.meetingWeekday,
            meetingTime: d.meetingTime,
            timezone: d.timezone,
            durationMin: d.durationMin,
            meetingLink: d.meetingLink || null,
            location: d.location || null,
            startDate: new Date(`${d.startDate}T12:00:00.000Z`),
            weeks: d.weeks,
            channelId: channel.id,
            secondAdultUserId,
            secondAdultSince: secondAdultUserId ? new Date() : null,
            members: { create: ambassadors.map((a) => ({ ambassadorId: a.id })) },
          },
        })
        const attendees = calendarUserIds(ambassadors, secondAdultUserId)
        const seriesId = `group-${group.id}`
        for (const m of schedule) {
          const ev = await tx.calendarEvent.create({
            data: {
              creatorId: actor.coachUserId,
              title: `${d.name}: week ${m.weekNo} meeting`,
              description: 'Your weekly NowTRANSFORMED group meeting.',
              type: 'MEETING',
              startTime: m.startsAt,
              endTime: m.endsAt,
              timezone: d.timezone,
              location: d.location || null,
              isOnline: !!d.meetingLink,
              meetingLink: d.meetingLink || null,
              seriesId,
              attendees: { create: attendees.map((userId) => ({ userId })) },
            },
          })
          await tx.groupSession.create({
            data: { groupId: group.id, weekNo: m.weekNo, startsAt: m.startsAt, endsAt: m.endsAt, calendarEventId: ev.id },
          })
        }
        return group.id
      },
      { timeout: 30000 },
    )
    revalidateGroups(groupId)
    if (secondAdultUserId) await notifySecondAdult(groupId, secondAdultUserId, null, actor.session.user.role === 'COACH')
    return { success: true, groupId }
  } catch (error) {
    console.error('createGroup failed:', error)
    return { error: 'Could not create the group. Please try again.' }
  }
}

/**
 * Edit the group. Name, link, location and length also update upcoming meetings and their
 * calendar events. A new day/time is saved on the group but does not move meetings already made.
 */
export async function updateGroup(groupId: string, input: GroupInput): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await getManagedGroup(groupId)
  if ('error' in g) return { error: g.error ?? 'Something went wrong.' }
  const cleaned = cleanForm(input)
  if ('error' in cleaned) return { error: cleaned.error }
  const d = cleaned.data
  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.ambassadorGroup.update({
          where: { id: groupId },
          data: {
            name: d.name,
            meetingWeekday: d.meetingWeekday,
            meetingTime: d.meetingTime,
            timezone: d.timezone,
            durationMin: d.durationMin,
            meetingLink: d.meetingLink || null,
            location: d.location || null,
          },
        })
        if (g.group.channelId) {
          await tx.collaborationChannel.update({
            where: { id: g.group.channelId },
            data: { name: d.name, defaultMeetingLink: d.meetingLink || null },
          })
        }
        const upcoming = await tx.groupSession.findMany({ where: { groupId, startsAt: { gte: new Date() } } })
        for (const s of upcoming) {
          const endsAt = new Date(s.startsAt.getTime() + d.durationMin * 60000)
          await tx.groupSession.update({ where: { id: s.id }, data: { endsAt } })
          if (s.calendarEventId) {
            await tx.calendarEvent.updateMany({
              where: { id: s.calendarEventId },
              data: {
                title: s.weekNo ? `${d.name}: week ${s.weekNo} meeting` : `${d.name} meeting`,
                endTime: endsAt,
                location: d.location || null,
                isOnline: !!d.meetingLink,
                meetingLink: d.meetingLink || null,
              },
            })
          }
        }
      },
      { timeout: 30000 },
    )
    revalidateGroups(groupId)
    return { success: true }
  } catch (error) {
    console.error('updateGroup failed:', error)
    return { error: 'Could not save the changes. Please try again.' }
  }
}

export async function archiveGroup(groupId: string, archived = true): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await getManagedGroup(groupId)
  if ('error' in g) return { error: g.error ?? 'Something went wrong.' }
  if (g.session.user.isImpersonating) return { error: 'You cannot archive a group while viewing as someone else.' }
  if (!archived) {
    // Bringing a group back: an under-18 in it needs a second adult who can help (not login off, not NOT_CLEAR).
    const cover = await secondAdultCover(g.group.secondAdultUserId)
    if (cover !== 'OK') {
      const members = await prisma.ambassadorGroupMember.findMany({ where: { groupId, leftAt: null }, select: { ambassador: { select: ambSelect } } })
      const refusal = under18NeedsSecond({ anyUnder18: members.some((m) => isMinor({ ...m.ambassador, userId: m.ambassador.userId ?? '' })), second: cover })
      if (refusal) return { error: refusal }
    }
  }
  await prisma.ambassadorGroup.update({ where: { id: groupId }, data: { isActive: !archived } })
  revalidateGroups(groupId)
  return { success: true }
}

/** Bring the chat and upcoming calendar invites in line with the current people. */
async function syncMembership(groupId: string, alsoManaged: string[] = []) {
  await syncGroupMembership(groupId, alsoManaged)
}

export async function addGroupMembers(groupId: string, ambassadorIds: string[]): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await getManagedGroup(groupId)
  if ('error' in g) return { error: g.error ?? 'Something went wrong.' }
  const ids = z.array(z.string().min(1)).min(1, 'Pick at least one ambassador').safeParse(ambassadorIds)
  if (!ids.success) return { error: ids.error.issues[0]?.message || 'Pick at least one ambassador' }
  const unique = Array.from(new Set(ids.data))
  // Coach path: members are always the coach's own ambassadors (checked below); refused after a NOT_CLEAR check.
  if (!(await coachMayRunGroups(g.group.coachId))) return { error: g.session.user.role === 'COACH' ? GROUPS_ON_HOLD_COACH : GROUPS_ON_HOLD_ADMIN }
  const found = await prisma.ambassador.findMany({ where: { id: { in: unique }, coachId: g.group.coachId }, select: ambSelect })
  if (found.length !== unique.length) return { error: 'You can only add your own ambassadors.' }
  // Anyone under 18 always has two adults: no under-18 joins a group with no second adult (current members carry on).
  const anyUnder18 = found.some((a) => isMinor({ ...a, userId: a.userId ?? '' }))
  const refusal = anyUnder18 ? under18NeedsSecond({ anyUnder18, second: await secondAdultCover(g.group.secondAdultUserId) }) : null
  if (refusal) return { error: refusal }
  try {
    for (const a of found) {
      await prisma.ambassadorGroupMember.upsert({
        where: { groupId_ambassadorId: { groupId, ambassadorId: a.id } },
        create: { groupId, ambassadorId: a.id },
        update: { leftAt: null },
      })
    }
    await syncMembership(groupId)
    revalidateGroups(groupId)
    return { success: true }
  } catch (error) {
    console.error('addGroupMembers failed:', error)
    return { error: 'Could not add them. Please try again.' }
  }
}

export async function removeGroupMember(groupId: string, ambassadorId: string): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await getManagedGroup(groupId)
  if ('error' in g) return { error: g.error ?? 'Something went wrong.' }
  if (g.session.user.isImpersonating) return { error: 'You cannot remove people while viewing as someone else.' }
  if (!ambassadorId) return { error: 'Something went wrong. Please try again.' }
  try {
    await prisma.ambassadorGroupMember.updateMany({ where: { groupId, ambassadorId, leftAt: null }, data: { leftAt: new Date() } })
    await syncMembership(groupId)
    revalidateGroups(groupId)
    return { success: true }
  } catch (error) {
    console.error('removeGroupMember failed:', error)
    return { error: 'Could not remove them. Please try again.' }
  }
}

const attendanceSchema = z.object({
  sessionId: z.string().min(1),
  ambassadorId: z.string().min(1),
  status: z.enum(['PRESENT', 'ABSENT', 'EXCUSED']),
})

export async function markAttendance(input: z.input<typeof attendanceSchema>): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const parsed = attendanceSchema.safeParse(input)
  if (!parsed.success) return { error: 'Something went wrong. Please try again.' }
  const { sessionId, ambassadorId, status } = parsed.data
  const meeting = await prisma.groupSession.findUnique({ where: { id: sessionId }, select: { groupId: true } })
  if (!meeting) return { error: 'Meeting not found.' }
  const g = await getManagedGroup(meeting.groupId)
  if ('error' in g) return { error: g.error ?? 'Something went wrong.' }
  const member = await prisma.ambassadorGroupMember.findUnique({
    where: { groupId_ambassadorId: { groupId: meeting.groupId, ambassadorId } },
  })
  if (!member) return { error: 'That ambassador is not in this group.' }
  try {
    await prisma.groupAttendance.upsert({
      where: { sessionId_ambassadorId: { sessionId, ambassadorId } },
      create: { sessionId, ambassadorId, status, markedById: g.session.user.id },
      update: { status, markedById: g.session.user.id, markedAt: new Date() },
    })
  } catch (error) {
    console.error('markAttendance failed:', error)
    return { error: 'Could not save that. Please tap again.' }
  }
  // Release C: an ambassador's "Go to your first group meeting" step.
  await afterAttendance(ambassadorId, status)
  revalidatePath(`/coach/groups/${meeting.groupId}/register`)
  return { success: true }
}

/**
 * Choose, change or clear a group's second adult. Admins (ADMIN) any time; the group's own coach only while it
 * has none (once one is set, only admins change it). The old one leaves the chat and future invites, the new one
 * joins, in ONE transaction with the change. Checked on the server: a Ready coach or an admin, never the group's
 * own coach, never NOT_CLEAR. The new one gets a notice and an email; the old one a notice.
 */
export async function setGroupSecondAdult(groupId: string, userId: string | null): Promise<Result> {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const g = await getManagedGroup(groupId)
  if ('error' in g) return { error: g.error ?? 'Something went wrong.' }
  if (g.session.user.isImpersonating) return { error: 'You cannot change this while viewing as someone else.' }
  const role = g.session.user.role as string
  const next = typeof userId === 'string' && userId ? userId : null
  const old = g.group.secondAdultUserId
  const isOwnCoach = role === 'COACH' && g.group.coach.userId === g.session.user.id
  if (role !== 'ADMIN' && !(isOwnCoach && !old && next)) {
    return { error: isOwnCoach ? 'Only the admin team can change the second adult once one is chosen.' : 'Only the admin team can change the second adult.' }
  }
  if (next === old) return { success: true }
  if (next) {
    const problem = await checkSecondAdult(next, g.group.coach.userId)
    if (problem) return { error: problem }
  }
  try {
    if (!(await changeSecondAdult(groupId, old, next))) return { error: 'Someone else just changed this. Please reload the page.' }
  } catch (error) {
    console.error('setGroupSecondAdult failed:', error)
    return { error: 'Could not save that. Nothing was changed. Please try again.' }
  }
  await prisma.auditLog.create({ data: { userId: g.session.user.id, action: 'GROUP_SECOND_ADULT', entityType: 'AmbassadorGroup', entityId: groupId, details: JSON.stringify({ from: old, to: next }) } }).catch(() => {})
  await notifySecondAdult(groupId, next, old, isOwnCoach)
  revalidateGroups(groupId)
  revalidatePath('/admin/coach-path')
  revalidatePath(`/admin/coaches/${g.group.coachId}`)
  return { success: true }
}
