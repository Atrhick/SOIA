/**
 * Server-only helpers for the Get Involved journey (database + email).
 * Not a 'use server' module: nothing here is callable from the browser.
 * Public entry points live in src/lib/actions/get-involved.ts.
 */
import { sendPushToUser } from '@/lib/push'
import { UNDER18_HOST_USER_WHERE, NOT_PAUSED_USER_WHERE } from '@/lib/coach-path/server'
import crypto from 'crypto'
import { headers } from 'next/headers'
import { Prisma, ProspectStatus } from '@prisma/client'
import prisma from '@/lib/prisma'
import { getWeeklyOutreach } from './weekly-outreach-server'
import { sendEmail } from '@/lib/email'
import {
  AgeRangeValue, BusyBlock, HostForSlots, Slot, ageRangeLabel, canMoveStatus, inviterRoleOf, generateSlots,
  linkStillValid, slugifyName,
} from './core'
import * as mail from './emails'
import { primeEmailFooter } from './emails/footer-settings'
import { createRateLimiter } from './rate-limit'
import { isMinor } from '@/lib/messaging/guardians'
import { publicMinorName } from './public-name'

export const newToken = () => crypto.randomBytes(24).toString('base64url')

// ---------- people ----------

/** Display name for any user: coach, ambassador or associate profile, else the email's local part. */
/** Where a host manages their calls: coaches have their own page, admins use the admin one. */
export const callsPathFor = (role?: string | null) => (role === 'COACH' ? '/coach/discovery-calls' : '/admin/discovery-calls')

/**
 * A login's names. `full` is for the team (admins, hosts, the inviter's own screens). `public` is what
 * people outside the team see (the /join page, emails and pages sent to the people they invite):
 * the full name for adults, first name and last initial for an under-18 ambassador (isMinor).
 */
export async function userDisplayName(userId: string): Promise<{ first: string; full: string; public: string; minor: boolean; email: string; role: string; inviterRole: 'COACH' | 'AMBASSADOR' | null; tz: string | null } | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      role: true,
      extraRoles: true,
      coachProfile: { select: { firstName: true, lastName: true } },
      ambassadorProfile: { select: { firstName: true, lastName: true, dateOfBirth: true, parentUserId: true, parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true } },
      associateProfile: { select: { firstName: true, lastName: true } },
      discoveryHost: { select: { displayName: true, timezone: true } },
    },
  })
  if (!u) return null
  const amb = u.ambassadorProfile
  const minor = !!amb && isMinor({ ...amb, userId })
  const tz = u.discoveryHost?.timezone ?? null
  // The role to show beside their name: coach or ambassador, held as the main role or an extra one
  // (an admin who is also a coach is shown as a coach).
  const inviterRole = inviterRoleOf(u)
  const p = u.coachProfile ?? u.ambassadorProfile ?? u.associateProfile
  if (minor && amb) {
    // An under-18 is named by their ambassador profile only, even if they hold another profile.
    return { first: amb.firstName, full: `${amb.firstName} ${amb.lastName}`.trim(), public: publicMinorName(amb.firstName, amb.lastName), minor, email: u.email, role: u.role, inviterRole, tz }
  }
  if (p) { const full = `${p.firstName} ${p.lastName}`.trim(); return { first: p.firstName, full, public: full, minor, email: u.email, role: u.role, inviterRole, tz } }
  if (u.discoveryHost) return { first: u.discoveryHost.displayName.split(' ')[0], full: u.discoveryHost.displayName, public: u.discoveryHost.displayName, minor, email: u.email, role: u.role, inviterRole, tz }
  const local = u.email.split('@')[0]
  return { first: local, full: local, public: local, minor, email: u.email, role: u.role, inviterRole, tz }
}

/** The user's invite slug, created on first use. */
export async function ensureInviteSlug(userId: string): Promise<string> {
  const existing = await prisma.user.findUnique({ where: { id: userId }, select: { inviteSlug: true } })
  if (existing?.inviteSlug) return existing.inviteSlug
  const name = await userDisplayName(userId)
  // Under 18: never the surname in a new link (existing links are kept as they are).
  const base = slugifyName(name ? (name.minor ? name.first : name.full) : 'member')
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${crypto.randomInt(10, 99)}${i}`
    try {
      await prisma.user.update({ where: { id: userId }, data: { inviteSlug: slug } })
      return slug
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue
      throw e
    }
  }
  throw new Error('Could not create an invite link')
}

export async function inviterBySlug(slug: string) {
  if (!slug) return null
  const u = await prisma.user.findUnique({ where: { inviteSlug: slug }, select: { id: true, status: true, role: true, extraRoles: true, invitePageOffAt: true } })
  // Only coaches and ambassadors (main or extra role) have a One-A-Day page, leaderboard place and My Team.
  if (!u || u.status !== 'ACTIVE' || !inviterRoleOf(u)) return null
  // Release B: a 17-and-under whose parent didn't turn the public invite page on has no page at all.
  if (u.invitePageOffAt) return null
  return { id: u.id, status: u.status, role: u.role, extraRoles: u.extraRoles }
}

/** Release B: true when this user's public invite page and link are off (see User.invitePageOffAt). */
export async function invitePageOff(userId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { invitePageOffAt: true } })
  return !!u?.invitePageOffAt
}

/**
 * Users who can invite: Coach or Ambassador as their main role or an extra one, whose invite page is on
 * (Release B: a 17-and-under without the parent's tick is left out of monthly groups, leaderboards and check-ins).
 */
export const INVITER_WHERE: Prisma.UserWhereInput = {
  OR: [{ role: { in: ['COACH', 'AMBASSADOR'] } }, { extraRoles: { hasSome: ['COACH', 'AMBASSADOR'] } }],
  invitePageOffAt: null,
}

// ---------- rate limiting (in-memory, per instance, same approach as login) ----------

// Bounded at 5000 keys; over the cap it evicts expired, then lowest-count keys, never everything (rate-limit.ts).
const limiter = createRateLimiter(5000)
export function rateLimited(key: string, max: number, windowMs: number): boolean {
  return limiter.hit(key, max, windowMs)
}

export async function clientIp(): Promise<string> {
  const h = await headers()
  // The left entries of X-Forwarded-For come from the client and can be faked.
  // The right-most one is added by Google's front end in production.
  const parts = (h.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return parts[parts.length - 1] || h.get('x-real-ip') || 'unknown'
}

// ---------- status ----------

/**
 * Unconditional status write + history. Kept for older callers; Get Involved journey moves use
 * transitionStatus() so two actions at once can't overwrite each other.
 */
export async function setStatus(tx: Prisma.TransactionClient, prospectId: string, from: ProspectStatus | null, to: ProspectStatus, changedBy: string | null, notes?: string) {
  await tx.prospect.update({ where: { id: prospectId }, data: { status: to } })
  if (from !== to) await tx.prospectStatusHistory.create({ data: { prospectId, fromStatus: from, toStatus: to, changedBy, notes } })
}

/** Thrown (to roll the transaction back) when a guarded status move finds the status already changed. */
export class StatusConflictError extends Error {
  constructor(public from: string, public to: string) {
    super('STATUS_CONFLICT')
    this.name = 'StatusConflictError'
  }
}
export const isStatusConflict = (e: unknown): e is StatusConflictError => e instanceof StatusConflictError

/**
 * Guarded status move: one conditional UPDATE ... WHERE id AND status = from (plus `where`), with
 * `data` written in the same statement. Postgres locks the row and re-checks the WHERE, so of two
 * concurrent moves from the same status only one succeeds. Returns false (nothing written) when the
 * status (or `where`) no longer matches or canMoveStatus() refuses the move; writes history otherwise.
 * Callers that already wrote something in the transaction should throw StatusConflictError on false.
 */
export async function transitionStatus(
  tx: Prisma.TransactionClient,
  prospectId: string,
  from: ProspectStatus,
  to: ProspectStatus,
  changedBy: string | null,
  notes?: string,
  opts: { data?: Prisma.ProspectUpdateManyMutationInput; where?: Prisma.ProspectWhereInput } = {},
): Promise<boolean> {
  if (!canMoveStatus(from, to)) return false
  const r = await tx.prospect.updateMany({ where: { ...opts.where, id: prospectId, status: from }, data: { ...opts.data, status: to } })
  if (r.count === 0) return false
  if (from !== to) await tx.prospectStatusHistory.create({ data: { prospectId, fromStatus: from, toStatus: to, changedBy, notes } })
  return true
}

/** transitionStatus that throws StatusConflictError instead of returning false. */
export async function mustTransition(...args: Parameters<typeof transitionStatus>): Promise<void> {
  if (!(await transitionStatus(...args))) throw new StatusConflictError(args[2], args[3])
}

/** Case-insensitive email match (older paths stored emails as typed). */
export const emailEquals = (email: string) => ({ equals: email.trim(), mode: 'insensitive' as const })

// ---------- slots ----------

const DEFAULT_RANGE: AgeRangeValue = 'AGE_25_55'

export async function eligibleHosts(ageRange: AgeRangeValue | null) {
  const range = ageRange ?? DEFAULT_RANGE
  return prisma.discoveryHost.findMany({
    // Coach path: under-18 calls only with admins or Ready coaches (already-booked calls are left alone).
    // A paused coach hosts nothing (Release 3); their booked calls stay and are listed for staff.
    where: { active: true, ageRanges: { has: range }, user: range === 'UNDER_18' ? { status: 'ACTIVE', AND: [UNDER18_HOST_USER_WHERE, NOT_PAUSED_USER_WHERE] } : { status: 'ACTIVE', ...NOT_PAUSED_USER_WHERE } },
    include: { availability: true },
  })
}

export async function openSlotsFor(ageRange: AgeRangeValue | null, now = new Date(), excludeCallId?: string): Promise<{ slots: Slot[]; hosts: Awaited<ReturnType<typeof eligibleHosts>> }> {
  const hosts = await eligibleHosts(ageRange)
  if (hosts.length === 0) return { slots: [], hosts }
  const busy = await busyBlocks(hosts.map((h) => h.userId), now, excludeCallId)
  const forSlots: HostForSlots[] = hosts.map((h) => ({ id: h.userId, timezone: h.timezone, availability: h.availability }))
  return { slots: generateSlots(forSlots, busy, now), hosts }
}

export async function busyBlocks(hostUserIds: string[], now: Date, excludeCallId?: string, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<BusyBlock[]> {
  const calls = await db.discoveryCall.findMany({
    where: { hostId: { in: hostUserIds }, status: 'BOOKED', endsAt: { gt: now }, ...(excludeCallId ? { id: { not: excludeCallId } } : {}) },
    select: { hostId: true, startsAt: true, endsAt: true },
  })
  return calls.map((c) => ({ hostId: c.hostId!, startsAt: c.startsAt, endsAt: c.endsAt }))
}

export async function upcomingCounts(hostUserIds: string[], now = new Date()): Promise<Record<string, number>> {
  const rows = await prisma.discoveryCall.groupBy({ by: ['hostId'], where: { hostId: { in: hostUserIds }, status: 'BOOKED', startsAt: { gt: now } }, _count: true })
  return Object.fromEntries(rows.map((r) => [r.hostId!, r._count]))
}

// ---------- journey lookups ----------

export async function prospectByJourneyToken(token: string) {
  if (!token || token.length < 16) return null
  return prisma.prospect.findUnique({
    where: { journeyToken: token },
    include: {
      discoveryCalls: { where: { status: 'BOOKED' }, orderBy: { startsAt: 'asc' }, take: 1, include: { host: { select: { id: true, discoveryHost: { select: { displayName: true, meetingUrl: true } } } } } },
    },
  })
}

export function journeyUsable(p: { journeyTokenIssuedAt: Date | null; discoveryCalls: { startsAt: Date }[] }, now = new Date()): boolean {
  // A booked upcoming call keeps its manage link working until the call.
  if (p.discoveryCalls.some((c) => c.startsAt > now)) return true
  return linkStillValid(p.journeyTokenIssuedAt, now)
}

// ---------- notifications ----------

export async function notifyAdmins(title: string, message: string, prospectId: string) {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })
  if (admins.length === 0) return
  await prisma.adminNotification.createMany({
    data: admins.map((a) => ({ userId: a.id, type: 'PROSPECT_STATUS_CHANGED' as const, title, message, entityType: 'Prospect', entityId: prospectId, actionUrl: `/admin/prospects/${prospectId}` })),
  })
}

/** Remove the admin notices about these prospects (their details were deleted: parent said no, 14-day clean-up, "Delete my details"). */
export async function removeProspectNotices(prospectIds: string[]): Promise<number> {
  if (prospectIds.length === 0) return 0
  const r = await prisma.adminNotification.deleteMany({ where: { entityType: 'Prospect', entityId: { in: prospectIds } } })
  return r.count
}

export function dashboardPathFor(role: string): string {
  return role === 'AMBASSADOR' ? '/ambassador/one-a-day' : '/coach/one-a-day'
}

/** Tell the inviter something happened. Never throws. */
export async function emailInviter(inviterId: string | null, prospectName: string, what: string) {
  if (!inviterId) return
  try {
    const u = await prisma.user.findUnique({ where: { id: inviterId }, select: { role: true, status: true } })
    const name = await userDisplayName(inviterId)
    if (!u || u.status !== 'ACTIVE' || !name) return
    const m = mail.inviterCallUpdateEmail({ inviterFirst: name.first, prospectName, what, dashUrl: mail.appUrl(dashboardPathFor(u.role)) })
    await Promise.all([sendEmail({ to: name.email, ...m }), sendPushToUser(inviterId, { title: prospectName, body: what, url: dashboardPathFor(u.role), tag: 'inviter-call' })])
  } catch (e) {
    console.error('[GET-INVOLVED] inviter email failed', e)
  }
}

/** Send the "new form" email to the inviter, with their invitations this week against their weekly goal. */
export async function emailInviterNewLead(inviterId: string, p: { name: string; ageRange: AgeRangeValue | null; city: string | null }) {
  try {
    const u = await prisma.user.findUnique({ where: { id: inviterId }, select: { role: true, extraRoles: true, status: true } })
    const name = await userDisplayName(inviterId)
    if (!u || u.status !== 'ACTIVE' || !name) return
    // The email links to their main view, so the goal is that view's role (coach first).
    const week = await getWeeklyOutreach(inviterId, inviterRoleOf(u) ?? 'AMBASSADOR')
    const m = mail.inviterNewLeadEmail({ inviterFirst: name.first, prospectName: p.name, ageLabel: ageRangeLabel(p.ageRange), city: p.city, minor: p.ageRange === 'UNDER_18', week, dashUrl: mail.appUrl(dashboardPathFor(u.role)) })
    await Promise.all([sendEmail({ to: name.email, ...m }), sendPushToUser(inviterId, { title: `${p.name} filled out your form`, body: p.ageRange === 'UNDER_18' ? 'Under 18: a parent says yes first.' : "Open Today's invite to see them.", url: dashboardPathFor(u.role), tag: 'inviter-lead' })])
  } catch (e) {
    console.error('[GET-INVOLVED] inviter email failed', e)
  }
}

/** Emails after a cancel, by the prospect or by staff. Used by the public and admin actions. */
export async function afterCancelEmails(
  p: { id?: string; firstName: string; lastName: string; email: string; ageRange: string | null; parentEmail: string | null; journeyToken: string | null; invitedById: string | null },
  call: { startsAt: Date; hostId: string | null; timezone?: string },
  opts: { byHost: boolean; noParent?: boolean },
) {
  const tz = call.timezone ?? 'America/Chicago'
  await primeEmailFooter()
  const m = mail.cancelledEmail({ firstName: p.firstName, startsAt: call.startsAt, tz, bookUrl: journeyUrl(p.journeyToken!), byHost: opts.byHost, noParent: opts.noParent, prospectId: p.id ?? null })
  await sendEmail({ to: p.email, ...m })
  if (p.ageRange === 'UNDER_18' && p.parentEmail) await sendEmail({ to: p.parentEmail, ...m })
  if (!opts.byHost && call.hostId) {
    const host = await userDisplayName(call.hostId)
    if (host) await sendEmail({ to: host.email, ...mail.hostCallEmail({ kind: 'cancelled', hostName: host.first, prospectName: `${p.firstName} ${p.lastName}`, startsAt: call.startsAt, ageLabel: ageRangeLabel(p.ageRange), inviterName: null, phone: null, parent: null, callsUrl: mail.appUrl(callsPathFor(host.role)), tz: host.tz }) })
  }
  await emailInviter(p.invitedById, `${p.firstName} ${p.lastName}`, opts.noParent ? 'needs to rebook so a parent can join the call' : 'cancelled their discovery call. A friendly check-in from you could help')
}

export const journeyUrl = (token: string) => mail.appUrl(`/discovery/${token}`)
export const consentUrl = (token: string) => mail.appUrl(`/consent/${token}`)
