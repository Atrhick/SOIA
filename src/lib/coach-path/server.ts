/**
 * Coach path, server side (not 'use server': nothing here is a public endpoint).
 * coachMayTakeNewAmbassadors is the ONE check every path that gives a coach a young person goes through
 * (guarded by coach-path-gate.test.ts, which fails if a new ambassador.create / coachId change skips it).
 */
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { COACH_NOT_READY, YOU_ARE_NOT_READY, readyNow, waitingForFinalCheck, type CoachPathFacts } from './core'

/** Ready, but the coach fee is still open: no new ambassadors yet (Pervis 2026-12-27). Groups, calls and second adult unaffected. */
export const COACH_FEE_DUE = "This coach is Ready but their coach fee isn't settled yet, so they can't take new ambassadors. Record the payment or give a discount on their coach record."
export const YOUR_FEE_DUE = "You can welcome new ambassadors once your coach fee is settled. You keep everyone you already have."

type Db = Prisma.TransactionClient | typeof prisma

/** Prisma filter for Ready coaches (Ready and the check still CLEAR). */
// A paused coach (Release 3) counts as not Ready everywhere this is used; readyAt itself is left alone.
export const READY_COACH_WHERE: Prisma.CoachProfileWhereInput = { coachPath: { is: { readyAt: { not: null }, bgStatus: 'CLEAR', pausedAt: null } } }

/** Pause (Release 3): the coach's own words, everywhere they are refused. No reason is ever shown to them. */
export const COACH_PAUSED_LINE = 'Your coaching is paused for now. Please get in touch with the team.'
/** Logins that aren't a paused coach: call hosts of any age range. */
export const NOT_PAUSED_USER_WHERE: Prisma.UserWhereInput = { NOT: { coachProfile: { is: { coachPath: { is: { pausedAt: { not: null } } } } } } }

/** The paused line when this login is a paused coach, else null. For collaboration writes. */
export async function pausedCoachLine(userId: string): Promise<string | null> {
  const n = await prisma.coachPath.count({ where: { pausedAt: { not: null }, coach: { userId } } })
  return n ? COACH_PAUSED_LINE : null
}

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

/**
 * A coach fee still open: not paid, not covered, not recorded by staff. PENDING only, the same rows the fee card
 * and syncCoachFeeDue handle, so nobody is blocked without a way to pay (FAILED is only written by "Not a fit").
 */
export const OPEN_COACH_FEE_WHERE: Prisma.ProspectPaymentWhereInput = { dueAfterJoin: true, status: 'PENDING' }

/**
 * Coaches who may take NEW ambassadors (Pervis 2026-12-27): Ready, and no coach fee still open. Coaches with
 * no fee row (everyone from before) are only held to Ready. Under-18 calls and being a second adult use
 * READY_COACH_WHERE alone: the fee is never about safety.
 */
export const NEW_AMBASSADOR_COACH_WHERE: Prisma.CoachProfileWhereInput = {
  AND: [READY_COACH_WHERE, { NOT: { user: { journeyProspect: { is: { payment: { is: OPEN_COACH_FEE_WHERE } } } } } }],
}

/** The ONE check for every new ambassador and coach change (and the "place with a coach" list uses its WHERE). */
export async function coachMayTakeNewAmbassadors(coachId: string | null | undefined, db: Db = prisma): Promise<boolean> {
  if (!coachId) return false
  return (await db.coachProfile.count({ where: { id: coachId, ...NEW_AMBASSADOR_COACH_WHERE } })) > 0
}

/** Why a coach can't take a new ambassador right now, in words for the person asking; null = they can. */
export async function newAmbassadorRefusal(coachId: string | null | undefined, forStaff: boolean, db: Db = prisma): Promise<string | null> {
  if (await coachMayTakeNewAmbassadors(coachId, db)) return null
  if (coachId && (await db.coachProfile.count({ where: { id: coachId, ...READY_COACH_WHERE } })) > 0) return forStaff ? COACH_FEE_DUE : YOUR_FEE_DUE
  return forStaff ? COACH_NOT_READY : YOU_ARE_NOT_READY
}

const factsSelect = {
  callKeptAt: true, ref1At: true, ref2At: true, bgStatus: true, coachReadyPassedAt: true, practiceStatus: true, readyOverrideAt: true, readyAt: true,
  approvedNoticeAt: true, finalCheckAskedAt: true,
} as const

/**
 * Recomputes Ready from the facts and writes readyAt when it changes. The only writer of readyAt.
 * Returns what happened; 'LOST' means the coach was Ready and no longer is (alert admins).
 */
export async function refreshCoachReady(coachId: string): Promise<'GAINED' | 'LOST' | 'SAME'> {
  const row = await prisma.coachPath.findUnique({ where: { coachId }, select: factsSelect })
  if (!row) return 'SAME'
  // Already Ready before the approved notice existed (or Ready with no notice for any reason): mark it as sent,
  // silently, before anything else, so losing and regaining Ready never emails them. readyAt is only written
  // here, so every Ready coach passes this line before they could ever regain Ready.
  if (row.readyAt && !row.approvedNoticeAt) await prisma.coachPath.updateMany({ where: { coachId, approvedNoticeAt: null }, data: { approvedNoticeAt: row.readyAt } })
  const ready = readyNow(row as CoachPathFacts)
  // A Ready coach is an active coach: lift the old onboarding status so /coach stops sending them to
  // the checklist and events open to them. Losing Ready leaves this status alone (the Ready check blocks).
  if (ready) await prisma.coachProfile.updateMany({ where: { id: coachId, coachStatus: 'ONBOARDING_INCOMPLETE' }, data: { coachStatus: 'ACTIVE_COACH' } })
  let out: 'GAINED' | 'LOST' | 'SAME' = 'SAME'
  if (ready && !row.readyAt) {
    const r = await prisma.coachPath.updateMany({ where: { coachId, readyAt: null }, data: { readyAt: new Date() } })
    out = r.count ? 'GAINED' : 'SAME'
  } else if (!ready && row.readyAt) {
    const r = await prisma.coachPath.updateMany({ where: { coachId, readyAt: { not: null } }, data: { readyAt: null } })
    out = r.count ? 'LOST' : 'SAME'
  }
  // Coach fee: due while Ready (Pervis 2026-12-27). Runs after readyAt is written; it never changes Ready.
  await import('@/lib/coach-fee/server').then((m) => m.syncCoachFeeDue(coachId)).catch((e) => console.error('[COACH-FEE] due check failed', e))
  // First Ready ever: one email + one bell to the coach (claimed once; after the fee sync so the amount is right).
  if (out === 'GAINED' && !row.approvedNoticeAt) {
    const claim = await prisma.coachPath.updateMany({ where: { coachId, approvedNoticeAt: null }, data: { approvedNoticeAt: new Date() } })
    if (claim.count) await import('./approved-notice').then((m) => m.sendApprovedNotice(coachId, !!row.readyOverrideAt)).catch((e) => console.error('[COACH-PATH] approved notice failed', e))
  }
  // Three steps done and no check recorded yet: one bell to every admin to send the permission form (once ever).
  if (!ready && !row.finalCheckAskedAt && row.bgStatus === 'NOT_RECORDED' && waitingForFinalCheck(row as CoachPathFacts)) {
    const claim = await prisma.coachPath.updateMany({ where: { coachId, finalCheckAskedAt: null }, data: { finalCheckAskedAt: new Date() } })
    if (claim.count) await import('./approved-notice').then((m) => m.askAdminsForFinalCheck(coachId)).catch((e) => console.error('[COACH-PATH] final check notice failed', e))
  }
  return out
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
