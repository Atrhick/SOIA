/**
 * Pause a coach (Release 3): who is told (server only, NOT 'use server'). Never throws into the caller.
 * Admins: one summary (with the staff-only reason) listing booked calls, groups and young people. For each active
 * group with someone under 18, the second adult and the admins get a bell that the coach can't host for now,
 * with no reason. The coach: a bell with the neutral line. Nothing is cancelled or moved.
 */
import prisma from '@/lib/prisma'
import { isMinor } from '@/lib/messaging/guardians'
import { COACH_PAUSED_LINE } from './server'

const fmt = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(d)

export const cantHostLine = (coach: string, group: string) => `${coach} can't host ${group}'s meetings for now. Nothing has been cancelled. The admin team will be in touch.`
export const canHostAgainLine = (coach: string, group: string) => `${coach} can host ${group}'s meetings again.`
export const UNPAUSED_LINE = 'Your coaching is no longer paused. Thank you for your patience.'

async function load(coachId: string) {
  const c = await prisma.coachProfile.findUnique({
    where: { id: coachId },
    select: {
      firstName: true, lastName: true, userId: true,
      _count: { select: { ambassadors: true } },
      ambassadorGroups: {
        where: { isActive: true },
        select: {
          id: true, name: true, secondAdultUserId: true,
          secondAdult: { select: { status: true, email: true, coachProfile: { select: { firstName: true, lastName: true } } } },
          members: { where: { leftAt: null }, select: { ambassador: { select: { dateOfBirth: true, parentUserId: true, parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true } } } },
        },
      },
    },
  })
  if (!c) return null
  const now = new Date()
  const groups = c.ambassadorGroups.map((g) => ({
    id: g.id, name: g.name,
    secondId: g.secondAdult?.status === 'ACTIVE' ? g.secondAdultUserId : null,
    secondName: g.secondAdult ? (`${g.secondAdult.coachProfile?.firstName ?? ''} ${g.secondAdult.coachProfile?.lastName ?? ''}`.trim() || g.secondAdult.email) : null,
    minor: g.members.some((m) => isMinor({ ...m.ambassador, userId: '' }, now)),
  }))
  return { name: `${c.firstName} ${c.lastName}`.trim() || 'A coach', userId: c.userId, youngPeople: c._count.ambassadors, groups }
}

async function adminIds(): Promise<string[]> {
  const a = await prisma.user.findMany({ where: { OR: [{ role: 'ADMIN' }, { extraRoles: { has: 'ADMIN' } }], status: 'ACTIVE' }, select: { id: true } })
  return a.map((x) => x.id)
}

export async function notifyPaused(coachId: string, reason: string | null): Promise<void> {
  try {
    const c = await load(coachId)
    if (!c) return
    const calls = await prisma.discoveryCall.findMany({ where: { hostId: c.userId, status: 'BOOKED', startsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' }, take: 10, select: { startsAt: true, prospect: { select: { ageRange: true } } } })
    const admins = await adminIds()
    const summary = [
      `${c.name} is paused. Nothing was cancelled or moved.`,
      calls.length ? `Booked calls with them (${calls.length}${calls.length === 10 ? '+' : ''}): ${calls.map((x) => `${fmt(x.startsAt)}${x.prospect?.ageRange === 'UNDER_18' ? ' (under 18)' : ''}`).join('; ')}. Please move them.` : 'No booked calls with them.',
      c.groups.length ? `Their groups (${c.groups.length}): ${c.groups.map((g) => `${g.name} (second adult: ${g.secondName ?? 'none'}${g.minor ? ', has someone under 18' : ''})`).join('; ')}.` : 'No active groups.',
      c.groups.length ? 'Members see "Meetings are on hold for now. The team will be in touch." in place of the link. Calendar invites still show the meeting link. Please let the group know.' : '',
      `Their young people: ${c.youngPeople}.`,
      reason ? `Reason (staff only): ${reason}` : '',
    ].filter(Boolean).join(' ')
    const rows: { userId: string; title: string; message: string; actionUrl: string }[] = admins.map((id) => ({ userId: id, title: 'Coach paused', message: summary, actionUrl: `/admin/coaches/${coachId}` }))
    for (const g of c.groups.filter((x) => x.minor)) {
      const line = cantHostLine(c.name, g.name)
      for (const id of Array.from(new Set([...admins, ...(g.secondId ? [g.secondId] : [])]))) rows.push({ userId: id, title: "Coach can't host for now", message: line, actionUrl: id === g.secondId && !admins.includes(id) ? '/coach' : `/admin/coaches/${coachId}` })
    }
    rows.push({ userId: c.userId, title: 'Coaching paused', message: COACH_PAUSED_LINE, actionUrl: '/coach/support' })
    await prisma.adminNotification.createMany({ data: rows.map((r) => ({ ...r, type: 'COACH_PATH' as const, entityType: 'CoachProfile', entityId: coachId })) })
  } catch (e) {
    console.error('[COACH-PAUSE] notice failed', e)
  }
}

export async function notifyUnpaused(coachId: string): Promise<void> {
  try {
    const c = await load(coachId)
    if (!c) return
    const admins = await adminIds()
    const rows: { userId: string; title: string; message: string; actionUrl: string }[] = admins.map((id) => ({ userId: id, title: 'Coach no longer paused', message: `${c.name} is no longer paused.`, actionUrl: `/admin/coaches/${coachId}` }))
    for (const g of c.groups.filter((x) => x.minor && x.secondId && !admins.includes(x.secondId))) rows.push({ userId: g.secondId!, title: 'Coach back', message: canHostAgainLine(c.name, g.name), actionUrl: '/coach' })
    rows.push({ userId: c.userId, title: 'Coaching no longer paused', message: UNPAUSED_LINE, actionUrl: '/coach' })
    await prisma.adminNotification.createMany({ data: rows.map((r) => ({ ...r, type: 'COACH_PATH' as const, entityType: 'CoachProfile', entityId: coachId })) })
  } catch (e) {
    console.error('[COACH-PAUSE] notice failed', e)
  }
}
