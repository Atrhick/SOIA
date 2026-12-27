/**
 * Coach path, server side (not 'use server': nothing here is a public endpoint).
 * coachMayTakeYoungPeople is the ONE check every path that gives a coach a young person goes through
 * (guarded by coach-path-gate.test.ts, which fails if a new ambassador.create / coachId change skips it).
 */
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { readyNow, type CoachPathFacts } from './core'

type Db = Prisma.TransactionClient | typeof prisma

/** Prisma filter for Ready coaches (Ready and the check still CLEAR). */
export const READY_COACH_WHERE: Prisma.CoachProfileWhereInput = { coachPath: { is: { readyAt: { not: null }, bgStatus: 'CLEAR' } } }

/**
 * Who may host a call with an under-18: an admin (main or extra role), or a Ready coach. Used by eligibleHosts,
 * so the booking page, the booking re-check and moving a call all follow it.
 */
export const UNDER18_HOST_USER_WHERE: Prisma.UserWhereInput = {
  OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }, { coachProfile: { is: READY_COACH_WHERE } }],
}

/**
 * Groups (QA round 1, Pervis's "current coaches keep their young people"): a coach may start a group
 * and add members while catching up, because groups only ever hold the coach's OWN ambassadors
 * (createGroup/addGroupMembers check ambassador.coachId), and only a Ready coach can get new ones.
 * Refused once their background check is NOT_CLEAR, and for an unknown coach.
 */
export async function coachMayRunGroups(coachId: string | null | undefined, db: Pick<typeof prisma, 'coachProfile'> = prisma): Promise<boolean> {
  if (!coachId) return false
  const c = await db.coachProfile.findUnique({ where: { id: coachId }, select: { id: true, coachPath: { select: { bgStatus: true } } } })
  return !!c && c.coachPath?.bgStatus !== 'NOT_CLEAR'
}

/** True only for a Ready coach. Every new ambassador, coach change and new group member goes through this. */
export async function coachMayTakeYoungPeople(coachId: string | null | undefined, db: Db = prisma): Promise<boolean> {
  if (!coachId) return false
  const row = await db.coachPath.findUnique({ where: { coachId }, select: { readyAt: true, bgStatus: true } })
  return !!row?.readyAt && row.bgStatus === 'CLEAR'
}

const factsSelect = {
  callKeptAt: true, ref1At: true, ref2At: true, bgStatus: true, coachReadyPassedAt: true, practiceStatus: true, readyOverrideAt: true, readyAt: true,
} as const

/**
 * Recomputes Ready from the facts and writes readyAt when it changes. The only writer of readyAt.
 * Returns what happened; 'LOST' means the coach was Ready and no longer is (alert admins).
 */
export async function refreshCoachReady(coachId: string): Promise<'GAINED' | 'LOST' | 'SAME'> {
  const row = await prisma.coachPath.findUnique({ where: { coachId }, select: factsSelect })
  if (!row) return 'SAME'
  // Coach fee: due once Meet us is complete. Separate from Ready on purpose (the fee never changes Ready).
  await import('@/lib/coach-fee/server').then((m) => m.syncCoachFeeDue(coachId)).catch((e) => console.error('[COACH-FEE] due check failed', e))
  const ready = readyNow(row as CoachPathFacts)
  // A Ready coach is an active coach: lift the old onboarding status so /coach stops sending them to
  // the checklist and events open to them. Losing Ready leaves this status alone (the Ready check blocks).
  if (ready) await prisma.coachProfile.updateMany({ where: { id: coachId, coachStatus: 'ONBOARDING_INCOMPLETE' }, data: { coachStatus: 'ACTIVE_COACH' } })
  if (ready && !row.readyAt) {
    const r = await prisma.coachPath.updateMany({ where: { coachId, readyAt: null }, data: { readyAt: new Date() } })
    return r.count ? 'GAINED' : 'SAME'
  }
  if (!ready && row.readyAt) {
    const r = await prisma.coachPath.updateMany({ where: { coachId, readyAt: { not: null } }, data: { readyAt: null } })
    return r.count ? 'LOST' : 'SAME'
  }
  return 'SAME'
}

/**
 * A NOT_CLEAR background check: tell every admin, with the coach's young people and upcoming under-18
 * calls listed so staff can decide what to do. Nothing is moved automatically.
 */
export async function alertNotClear(coachId: string, wasReady: boolean): Promise<void> {
  const coach = await prisma.coachProfile.findUnique({
    where: { id: coachId },
    select: {
      firstName: true, lastName: true, userId: true,
      ambassadors: { select: { firstName: true, lastName: true, dateOfBirth: true, parentEmail: true, parentUserId: true }, orderBy: { firstName: 'asc' } },
    },
  })
  if (!coach) return
  const { isMinor } = await import('@/lib/messaging/guardians')
  const now = new Date()
  const kids = coach.ambassadors.map((a) => `${a.firstName} ${a.lastName}${isMinor({ ...a, userId: '' }, now) ? ' (under 18)' : ''}`)
  const calls = await prisma.discoveryCall.count({ where: { hostId: coach.userId, status: 'BOOKED', startsAt: { gte: now }, prospect: { ageRange: 'UNDER_18' } } })
  const name = `${coach.firstName} ${coach.lastName}`.trim()
  const parts = [
    `${name}'s background check was recorded as not clear.${wasReady ? ' They are no longer Ready.' : ''} They can't take new young people or host calls with under-18s.`,
    kids.length ? `Their young people (${kids.length}): ${kids.slice(0, 20).join(', ')}${kids.length > 20 ? ', and more' : ''}. Moving them is a staff decision.` : 'They have no young people right now.',
    calls ? `${calls} upcoming call${calls === 1 ? '' : 's'} with an under-18 ${calls === 1 ? 'is' : 'are'} booked with them. Please move ${calls === 1 ? 'it' : 'them'}.` : '',
  ].filter(Boolean)
  const admins = await prisma.user.findMany({ where: { OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }], status: 'ACTIVE' }, select: { id: true } })
  if (!admins.length) return
  await prisma.adminNotification.createMany({
    data: admins.map((a) => ({ userId: a.id, type: 'COACH_PATH' as const, title: 'Background check not clear', message: parts.join(' '), entityType: 'CoachProfile', entityId: coachId, actionUrl: `/admin/coaches/${coachId}` })),
  })
}
