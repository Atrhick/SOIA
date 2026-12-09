/** Read-only queries for the One-A-Day dashboards and leaderboard. Server only. */
import { invitePrograms } from './program-welcome-server'
import { TZDate } from '@date-fns/tz'
import prisma from '@/lib/prisma'
import { BUSINESS_TZ, computeStreak, inviterRoleOf, isGetInvolvedRole, rankLeaderboard, roleConfigFromRow, roleLabel } from './core'
import { INVITER_WHERE, ensureInviteSlug, userDisplayName } from './server'
import { getWeeklyOutreachFor } from './weekly-outreach-server'
import { appUrl } from './emails'

export type BoardRole = 'ALL' | 'COACH' | 'AMBASSADOR'

export function monthStart(now = new Date()): Date {
  const z = new TZDate(now.getTime(), BUSINESS_TZ)
  return new Date(new TZDate(z.getFullYear(), z.getMonth(), 1, 0, 0, 0, BUSINESS_TZ).getTime())
}

/** People who reached ACCOUNT_CREATED since a date, by inviter. Uses the status-history date, which later edits don't move. */
export async function joinedByInviter(since: Date | null): Promise<Map<string, number>> {
  const rows = await prisma.prospectStatusHistory.findMany({
    where: { toStatus: 'ACCOUNT_CREATED', createdAt: since ? { gte: since } : undefined, prospect: { invitedById: { not: null }, status: 'ACCOUNT_CREATED' } },
    distinct: ['prospectId'],
    select: { prospect: { select: { invitedById: true } } },
  })
  const m = new Map<string, number>()
  for (const r of rows) { const id = r.prospect.invitedById!; m.set(id, (m.get(id) ?? 0) + 1) }
  return m
}

export async function leaderboard(opts: { since: Date | null; role: BoardRole; now?: Date }) {
  const now = opts.now ?? new Date()
  const since = opts.since
  const created = since ? { gte: since } : undefined
  const [forms, joined] = await Promise.all([
    prisma.prospect.groupBy({ by: ['invitedById'], where: { invitedById: { not: null }, createdAt: created }, _count: true }),
    joinedByInviter(since),
  ])
  const ids = Array.from(new Set([...forms.map((r) => r.invitedById!), ...Array.from(joined.keys())]))
  if (ids.length === 0) return []
  const found = await prisma.user.findMany({
    where: { id: { in: ids }, status: 'ACTIVE', ...(opts.role === 'ALL' ? INVITER_WHERE : { OR: [{ role: opts.role }, { extraRoles: { has: opts.role } }] }) },
    select: { id: true, role: true, extraRoles: true },
  })
  // Board role: the one asked for, else the inviter role they hold (an Admin + Coach shows as a coach).
  const users = found.map((u) => ({ id: u.id, role: opts.role === 'ALL' ? (inviterRoleOf(u) ?? u.role) : opts.role }))
  const recent = await prisma.prospect.findMany({ where: { invitedById: { in: users.map((u) => u.id) }, createdAt: { gte: new Date(now.getTime() - 120 * 86400_000) } }, select: { invitedById: true, createdAt: true } })
  const kept = await prisma.discoveryCall.groupBy({ by: ['prospectId'], where: { status: 'KEPT', prospect: { invitedById: { in: users.map((u) => u.id) } }, outcomeAt: created }, _count: true })
  const keptByProspect = kept.length ? await prisma.prospect.findMany({ where: { id: { in: kept.map((k) => k.prospectId) } }, select: { invitedById: true } }) : []

  const rows = await Promise.all(users.map(async (u) => {
    const name = await userDisplayName(u.id)
    return {
      userId: u.id,
      name: name?.full ?? 'Member',
      role: u.role,
      forms: forms.find((f) => f.invitedById === u.id)?._count ?? 0,
      joined: joined.get(u.id) ?? 0,
      callsKept: keptByProspect.filter((k) => k.invitedById === u.id).length,
      streak: computeStreak(recent.filter((r) => r.invitedById === u.id).map((r) => r.createdAt), now).streak,
    }
  }))
  return rankLeaderboard(rows)
}

export async function inviterDashboard(userId: string, role: 'COACH' | 'AMBASSADOR') {
  const now = new Date()
  const since = monthStart(now)
  const slug = await ensureInviteSlug(userId)
  const [people, recent, board, overall, programs] = await Promise.all([
    prisma.prospect.findMany({
      where: { invitedById: userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true, firstName: true, lastName: true, ageRange: true, status: true, createdAt: true, inviteSource: true,
        discoveryCalls: { where: { status: 'BOOKED' }, orderBy: { startsAt: 'asc' }, take: 1, select: { startsAt: true } },
      },
    }),
    prisma.prospect.findMany({ where: { invitedById: userId, createdAt: { gte: new Date(now.getTime() - 400 * 86400_000) } }, select: { createdAt: true } }),
    leaderboard({ since, role }),
    leaderboard({ since, role: 'ALL' }),
    invitePrograms(userId),
  ])
  const { streak, doneToday } = computeStreak(recent.map((r) => r.createdAt), now)
  const me = overall.find((r) => r.userId === userId)
  return {
    shareUrl: appUrl(`/join/${slug}`),
    // One link per live program page; its welcome email is about that program once the note is approved.
    programLinks: programs.map((pr) => ({ name: pr.label, url: appUrl(`/join/${slug}/${pr.slug}`), emailReady: !!pr.note })),
    streak,
    doneToday,
    formsThisMonth: me?.forms ?? recent.filter((r) => r.createdAt >= since).length,
    joinedThisMonth: me?.joined ?? 0,
    myRank: me?.rank ?? null,
    people: people.map((p) => ({
      id: p.id,
      name: `${p.firstName} ${p.lastName}`,
      ageRange: p.ageRange,
      status: p.status,
      createdAt: p.createdAt.toISOString(),
      added: p.inviteSource === 'INVITER_ADDED',
      nextCall: p.discoveryCalls[0]?.startsAt.toISOString() ?? null,
    })),
    roleBoard: board.slice(0, 10),
    overallBoard: overall.slice(0, 10),
  }
}

export type TeamGroup = 'COACH' | 'AMBASSADOR' | 'OTHER'

/**
 * My Team: people who finished the journey through this inviter (ACCOUNT_CREATED with a login),
 * with their own invites this month, invitations this week against their weekly goal (coaches 7,
 * ambassadors 1; others none) and team size, plus the inviter's headline numbers.
 */
export async function myTeam(userId: string, role: 'COACH' | 'AMBASSADOR') {
  const now = new Date()
  const since = monthStart(now)
  const rows = await prisma.prospect.findMany({
    where: { invitedById: userId, status: 'ACCOUNT_CREATED', userId: { not: null } },
    orderBy: [{ joinedAt: 'desc' }, { updatedAt: 'desc' }],
    take: 500,
    select: {
      id: true, firstName: true, lastName: true, email: true, journeyRole: true, roleConfigSnapshot: true, joinedAt: true, updatedAt: true, userId: true,
      user: { select: { role: true, email: true, status: true } },
    },
  })
  const memberIds = rows.map((r) => r.userId!)
  const weekly = rows.filter((r) => r.user?.role === 'COACH' || r.user?.role === 'AMBASSADOR').map((r) => ({ userId: r.userId!, role: r.user!.role as 'COACH' | 'AMBASSADOR' }))
  const [invites, board, joined, teamOf, weeks] = await Promise.all([
    memberIds.length
      ? prisma.prospect.findMany({ where: { invitedById: { in: memberIds }, createdAt: { gte: since } }, select: { invitedById: true, createdAt: true } })
      : Promise.resolve([] as { invitedById: string | null; createdAt: Date }[]),
    leaderboard({ since, role }),
    joinedByInviter(since),
    memberIds.length ? joinedByInviter(null) : Promise.resolve(new Map<string, number>()),
    getWeeklyOutreachFor(weekly, now, 0),
  ])
  const byMember = new Map<string, Date[]>()
  for (const i of invites) { const list = byMember.get(i.invitedById!) ?? []; list.push(i.createdAt); byMember.set(i.invitedById!, list) }

  const members = rows.map((r) => {
    const dates = byMember.get(r.userId!) ?? []
    const userRole = r.user?.role ?? 'VOLUNTEER'
    const label = isGetInvolvedRole(r.journeyRole) ? roleConfigFromRow(r.journeyRole, r.roleConfigSnapshot as Record<string, unknown> | null).label : roleLabel(null)
    const group: TeamGroup = userRole === 'COACH' ? 'COACH' : userRole === 'AMBASSADOR' ? 'AMBASSADOR' : 'OTHER'
    return {
      id: r.id,
      name: `${r.firstName} ${r.lastName}`.trim(),
      firstName: r.firstName,
      email: r.user?.email ?? r.email,
      roleLabel: label,
      group,
      joinedAt: (r.joinedAt ?? r.updatedAt).toISOString(),
      invitesThisMonth: dates.filter((d) => d >= since).length,
      thisWeek: weeks.get(r.userId!)?.count ?? 0,
      /** null = not a coach or ambassador, so no weekly goal. */
      weekTarget: weeks.get(r.userId!)?.target ?? null,
      theirTeam: teamOf.get(r.userId!) ?? 0,
    }
  })
  return {
    onTeam: members.length,
    joinedThisMonth: joined.get(userId) ?? 0,
    invitedByTeamThisMonth: members.reduce((n, m) => n + m.invitesThisMonth, 0),
    rank: board.find((b) => b.userId === userId)?.rank ?? null,
    members,
    now: now.toISOString(),
  }
}
export type MyTeamData = Awaited<ReturnType<typeof myTeam>>
export type TeamMember = MyTeamData['members'][number]
