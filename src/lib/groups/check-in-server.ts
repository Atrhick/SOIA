/** After-meeting check-in: what a person still has to answer, and the admin lists (server only, NOT 'use server'). */
import prisma from '@/lib/prisma'
import { isMinor } from '@/lib/messaging/guardians'
import { CHECK_IN_WINDOW_MS, type CheckInRole } from './check-in'

export interface PendingCheckIn {
  sessionId: string
  groupId: string
  groupName: string
  when: string
  asRole: CheckInRole
  askSecondAdult: boolean
}

const MINOR_SELECT = { dateOfBirth: true, parentUserId: true, parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true } as const

export function meetingWhen(d: Date, tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(d)
  } catch {
    return d.toISOString().slice(0, 10)
  }
}

/** Does the group have someone under 18 right now (current members)? */
export async function groupHasMinor(groupId: string, now = new Date()): Promise<boolean> {
  const members = await prisma.ambassadorGroupMember.findMany({ where: { groupId, leftAt: null }, select: { ambassador: { select: MINOR_SELECT } } })
  return members.some((m) => isMinor({ ...m.ambassador, userId: '' }, now))
}

/** Meetings that ended in the last 7 days, where this login is the coach or the second adult, not yet answered. */
export async function pendingCheckIns(userId: string, now = new Date()): Promise<PendingCheckIn[]> {
  const sessions = await prisma.groupSession.findMany({
    where: {
      cancelled: false,
      endsAt: { lte: now, gt: new Date(now.getTime() - CHECK_IN_WINDOW_MS) },
      group: { isActive: true, OR: [{ coach: { userId } }, { secondAdultUserId: userId }] },
      checkIns: { none: { userId } },
    },
    orderBy: { startsAt: 'desc' },
    take: 10,
    select: { id: true, startsAt: true, group: { select: { id: true, name: true, timezone: true, secondAdultUserId: true, coach: { select: { userId: true } } } } },
  })
  const minor = new Map<string, boolean>()
  const out: PendingCheckIn[] = []
  for (const s of sessions) {
    if (!minor.has(s.group.id)) minor.set(s.group.id, await groupHasMinor(s.group.id, now))
    out.push({
      sessionId: s.id,
      groupId: s.group.id,
      groupName: s.group.name,
      when: meetingWhen(s.startsAt, s.group.timezone),
      asRole: s.group.coach.userId === userId ? 'COACH' : 'SECOND_ADULT',
      askSecondAdult: minor.get(s.group.id)!,
    })
  }
  return out
}

export interface CheckInRow {
  id: string
  answer: string
  secondAdultThere: boolean | null
  asRole: string
  answeredAt: Date
  handledAt: Date | null
  adultName: string
  groupName: string
  groupId: string
  coachId: string
  when: string
}

const ROW_SELECT = {
  id: true, answer: true, secondAdultThere: true, asRole: true, answeredAt: true, handledAt: true,
  user: { select: { email: true, coachProfile: { select: { firstName: true, lastName: true } } } },
  session: { select: { startsAt: true, group: { select: { id: true, name: true, timezone: true, coachId: true } } } },
} as const

type RawRow = { id: string; answer: string; secondAdultThere: boolean | null; asRole: string; answeredAt: Date; handledAt: Date | null; user: { email: string; coachProfile: { firstName: string; lastName: string } | null }; session: { startsAt: Date; group: { id: string; name: string; timezone: string; coachId: string } } }

export async function adultLabel(userId: string): Promise<string> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, coachProfile: { select: { firstName: true, lastName: true } } } })
  return nameOf(u)
}
function nameOf(u: { email: string; coachProfile: { firstName: string; lastName: string } | null } | null): string {
  if (!u) return 'Someone'
  return `${u.coachProfile?.firstName ?? ''} ${u.coachProfile?.lastName ?? ''}`.trim() || u.email
}
function toRow(r: RawRow): CheckInRow {
  return {
    id: r.id, answer: r.answer, secondAdultThere: r.secondAdultThere, asRole: r.asRole, answeredAt: r.answeredAt, handledAt: r.handledAt,
    adultName: nameOf(r.user), groupName: r.session.group.name, groupId: r.session.group.id, coachId: r.session.group.coachId,
    when: meetingWhen(r.session.startsAt, r.session.group.timezone),
  }
}

/** /admin/coach-path: counts for the last 30 days, open Need help, and second adult not there (last 30 days). */
export async function checkInOverview(now = new Date()) {
  const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
  const [byAnswer, openHelp, noSecond] = await Promise.all([
    prisma.meetingCheckIn.groupBy({ by: ['answer'], where: { answeredAt: { gte: since } }, _count: { _all: true } }),
    prisma.meetingCheckIn.findMany({ where: { answer: 'NEED_HELP', handledAt: null }, orderBy: { answeredAt: 'asc' }, take: 50, select: ROW_SELECT }),
    prisma.meetingCheckIn.findMany({ where: { secondAdultThere: false, answeredAt: { gte: since } }, orderBy: { answeredAt: 'desc' }, take: 50, select: ROW_SELECT }),
  ])
  const count = (a: string) => byAnswer.find((b) => b.answer === a)?._count._all ?? 0
  return {
    great: count('GREAT'), okay: count('OKAY'), needHelp: count('NEED_HELP'),
    openHelp: (openHelp as RawRow[]).map(toRow),
    noSecondAdult: (noSecond as RawRow[]).map(toRow),
  }
}

/** The coach record: the last check-ins for this coach's groups (theirs and their second adults'). */
export async function lastCheckInsForCoach(coachId: string, take = 6): Promise<CheckInRow[]> {
  const rows = await prisma.meetingCheckIn.findMany({ where: { session: { group: { coachId } } }, orderBy: { answeredAt: 'desc' }, take, select: ROW_SELECT })
  return (rows as RawRow[]).map(toRow)
}
