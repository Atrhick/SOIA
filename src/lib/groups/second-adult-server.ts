/**
 * Second adult, database side (server only, NOT 'use server': nothing here is a public endpoint).
 * Rules in ./second-adult.ts. Chat and calendar seats are kept in step by syncMembership (actions).
 */
import prisma from '@/lib/prisma'
import { READY_COACH_WHERE } from '@/lib/coach-path/server'
import { ADMIN_TEAM_LABEL } from '@/lib/messaging/display-name'
import { isMinor } from '@/lib/messaging/guardians'
import { secondAdultProblem, type SecondAdultCandidate } from './second-adult'

const ADMIN_WHERE = { OR: [{ role: 'ADMIN' as const }, { extraRoles: { has: 'ADMIN' as const } }] }

/** A name safe to show anyone (ambassadors and parents included): never an email or part of one. */
export async function adultName(userId: string | null): Promise<string | null> {
  if (!userId) return null
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { coachProfile: { select: { firstName: true, lastName: true } }, associateProfile: { select: { firstName: true, lastName: true } }, discoveryHost: { select: { displayName: true } } },
  })
  if (!u) return null
  const p = u.coachProfile ?? u.associateProfile
  if (p) return `${p.firstName} ${p.lastName}`.trim()
  return u.discoveryHost?.displayName?.trim() || ADMIN_TEAM_LABEL
}

export async function loadCandidate(userId: string): Promise<SecondAdultCandidate | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true, role: true, extraRoles: true } })
  if (!u) return null
  const readyCoach = (await prisma.coachProfile.count({ where: { userId, ...READY_COACH_WHERE } })) > 0
  return { userId: u.id, active: u.status === 'ACTIVE', isAdmin: u.role === 'ADMIN' || u.extraRoles.includes('ADMIN'), readyCoach }
}

/** The server check: null = this person may be the second adult of a group run by `groupCoachUserId`. */
export async function checkSecondAdult(userId: string, groupCoachUserId: string): Promise<string | null> {
  return secondAdultProblem(await loadCandidate(userId), groupCoachUserId)
}

export interface AdultOption { userId: string; name: string; kind: 'COACH' | 'ADMIN' }

/** Who can be picked: Ready coaches first, then admins. Never the group's own coach. */
export async function eligibleSecondAdults(groupCoachUserId: string): Promise<AdultOption[]> {
  const coaches = await prisma.coachProfile.findMany({
    where: { ...READY_COACH_WHERE, user: { status: 'ACTIVE' }, userId: { not: groupCoachUserId } },
    select: { userId: true, firstName: true, lastName: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  })
  const coachIds = new Set(coaches.map((c) => c.userId))
  const admins = await prisma.user.findMany({ where: { ...ADMIN_WHERE, status: 'ACTIVE', id: { not: groupCoachUserId } }, select: { id: true }, orderBy: { createdAt: 'asc' } })
  const adminOpts: AdultOption[] = []
  for (const a of admins) {
    if (coachIds.has(a.id)) continue
    const name = await adultName(a.id)
    adminOpts.push({ userId: a.id, name: name === ADMIN_TEAM_LABEL ? `${ADMIN_TEAM_LABEL} (${adminOpts.length + 1})` : name ?? ADMIN_TEAM_LABEL, kind: 'ADMIN' })
  }
  return [...coaches.map((c) => ({ userId: c.userId, name: `${c.firstName} ${c.lastName}`.trim(), kind: 'COACH' as const })), ...adminOpts]
}

/** Has this coach ever had a group (archived ones count)? */
export async function coachHadGroup(coachId: string): Promise<boolean> {
  return (await prisma.ambassadorGroup.count({ where: { coachId } })) > 0
}

const ambAgeSelect = { userId: true, dateOfBirth: true, parentUserId: true, parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true } as const

/** Active groups with an under-18 member and no second adult (for /admin/coach-path; nothing is blocked). */
export async function groupsMissingSecondAdult(now = new Date()) {
  const groups = await prisma.ambassadorGroup.findMany({
    where: { isActive: true, secondAdultUserId: null },
    select: {
      id: true, name: true,
      coach: { select: { id: true, firstName: true, lastName: true } },
      members: { where: { leftAt: null }, select: { ambassador: { select: ambAgeSelect } } },
    },
    orderBy: { createdAt: 'asc' },
  })
  return groups
    .filter((g) => g.members.some((m) => isMinor({ ...m.ambassador, userId: m.ambassador.userId ?? '' }, now)))
    .map((g) => ({ id: g.id, name: g.name, coachId: g.coach.id, coachName: `${g.coach.firstName} ${g.coach.lastName}`.trim(), members: g.members.length }))
}

/** Coach record (admins): this coach's groups with their second adult and who could be picked. */
export async function staffGroupsFor(coachId: string, coachUserId: string, now = new Date()) {
  const groups = await prisma.ambassadorGroup.findMany({
    where: { coachId },
    select: {
      id: true, name: true, isActive: true, secondAdultUserId: true,
      members: { where: { leftAt: null }, select: { ambassador: { select: ambAgeSelect } } },
    },
    orderBy: [{ isActive: 'desc' }, { startDate: 'desc' }],
  })
  if (!groups.length) return []
  const options = await eligibleSecondAdults(coachUserId)
  const rows = []
  for (const g of groups) {
    const secondAdultName = await adultName(g.secondAdultUserId)
    // Someone who has since stopped being Ready stays as they are (the group carries on), so keep them in the list.
    const opts = g.secondAdultUserId && !options.some((o) => o.userId === g.secondAdultUserId)
      ? [{ userId: g.secondAdultUserId, name: `${secondAdultName ?? 'Current second adult'} (current)`, kind: 'COACH' as const }, ...options]
      : options
    rows.push({
      id: g.id, name: g.name, isActive: g.isActive, members: g.members.length,
      under18: g.members.some((m) => isMinor({ ...m.ambassador, userId: m.ambassador.userId ?? '' }, now)),
      secondAdultUserId: g.secondAdultUserId, secondAdultName, options: opts,
    })
  }
  return rows
}
