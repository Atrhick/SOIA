/**
 * Coach path: data for the admin screens (the coach's card and /admin/coach-path). Server only.
 * Admin pages only; counts are computed here so the page shows counts, never raw rows it doesn't need.
 */
import prisma from '@/lib/prisma'
import { isMinor } from '@/lib/messaging/guardians'
import { BG_LABEL, EMPTY_PATH, PRACTICE_LABEL, STATE_LABEL, coachState, readyNow, sortForAdmin, stillToDo, waitingForFinalCheck, type BgStatus, type CoachPathFacts, type CoachState, type PracticeStatus } from './core'
import { OPEN_COACH_FEE_WHERE, UNDER18_HOST_USER_WHERE } from './server'

/** Login ids (of these) whose coach fee is still open. Staff see "Ready, fee due" (no new ambassadors yet). */
async function openFeeUserIds(userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set()
  const rows = await prisma.prospectPayment.findMany({ where: { ...OPEN_COACH_FEE_WHERE, prospect: { userId: { in: userIds } } }, select: { prospect: { select: { userId: true } } } })
  return new Set(rows.map((r) => r.prospect.userId!).filter(Boolean))
}
const READY_FEE_DUE = 'Ready, fee due'

const AGE = { dateOfBirth: true, parentUserId: true, parentFirstName: true, parentLastName: true, parentEmail: true, parentPhone: true } as const
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null)

/** Pause (Release 3): shown instead of the usual state. */
export const PAUSED_LABEL = 'Paused'

export interface CoachPathCardData {
  coachId: string
  firstName: string
  state: CoachState
  stateLabel: string
  ready: boolean
  /** Ready with the coach fee still open: no new ambassadors until it is settled (calls, groups, second adult unaffected). */
  feeDue: boolean
  readyAt: string | null
  callKeptAt: string | null
  suggestedCallDate: string | null
  ref1Name: string | null
  ref1At: string | null
  ref2Name: string | null
  ref2At: string | null
  bgStatus: BgStatus
  bgLabel: string
  bgDate: string | null
  coachReadyPassedAt: string | null
  practiceStatus: PracticeStatus
  practiceLabel: string
  override: { at: string; reason: string } | null
  /** Paused by an admin (Release 3): counts as not Ready everywhere. reason is staff-only. */
  paused: { at: string; reason: string | null } | null
  stillToDo: string[]
  ambassadors: number
  under18: number
  activeGroups: number
  upcomingUnder18Calls: number
}

export async function loadCoachPathCard(coachId: string, now = new Date()): Promise<CoachPathCardData | null> {
  const c = await prisma.coachProfile.findUnique({
    where: { id: coachId },
    select: {
      id: true, firstName: true, coachStatus: true, userId: true,
      coachPath: true,
      ambassadors: { select: AGE },
      _count: { select: { ambassadorGroups: { where: { isActive: true } } } },
    },
  })
  if (!c) return null
  const p = c.coachPath
  const facts: CoachPathFacts = p ? { ...p } : EMPTY_PATH
  const ready = !!p?.readyAt && readyNow(facts) && !p?.pausedAt
  const under18 = c.ambassadors.filter((a) => isMinor({ ...a, userId: '' }, now)).length
  // A kept discovery call on this coach's own Get Involved journey, offered as the date to record.
  const kept = await prisma.discoveryCall.findFirst({ where: { status: 'KEPT', prospect: { userId: c.userId } }, orderBy: { startsAt: 'desc' }, select: { startsAt: true } })
  const upcomingUnder18Calls = await prisma.discoveryCall.count({ where: { hostId: c.userId, status: 'BOOKED', startsAt: { gte: now }, prospect: { ageRange: 'UNDER_18' } } })
  const state = coachState({ ready, legacyActive: c.coachStatus === 'ACTIVE_COACH', ambassadors: c.ambassadors.length, activeGroups: c._count.ambassadorGroups })
  const feeDue = ready && (await openFeeUserIds([c.userId])).has(c.userId)
  return {
    coachId: c.id,
    firstName: c.firstName,
    state,
    stateLabel: p?.pausedAt ? PAUSED_LABEL : feeDue ? READY_FEE_DUE : STATE_LABEL[state],
    ready,
    feeDue,
    readyAt: p?.readyAt?.toISOString() ?? null,
    callKeptAt: day(p?.callKeptAt),
    suggestedCallDate: day(kept?.startsAt),
    ref1Name: p?.ref1Name ?? null,
    ref1At: day(p?.ref1At),
    ref2Name: p?.ref2Name ?? null,
    ref2At: day(p?.ref2At),
    bgStatus: facts.bgStatus,
    bgLabel: BG_LABEL[facts.bgStatus],
    bgDate: day(p?.bgDate),
    coachReadyPassedAt: day(p?.coachReadyPassedAt),
    practiceStatus: facts.practiceStatus,
    practiceLabel: PRACTICE_LABEL[facts.practiceStatus],
    override: p?.readyOverrideAt ? { at: day(p.readyOverrideAt)!, reason: p.readyOverrideReason ?? '' } : null,
    paused: p?.pausedAt ? { at: day(p.pausedAt)!, reason: p.pauseReason } : null,
    stillToDo: stillToDo(facts),
    ambassadors: c.ambassadors.length,
    under18,
    activeGroups: c._count.ambassadorGroups,
    upcomingUnder18Calls,
  }
}

export interface CoachPathRow {
  coachId: string
  name: string
  state: CoachState
  stateLabel: string
  ambassadors: number
  under18: number
  activeGroups: number
  bgLabel: string
  stillToDo: string[]
  feeDue: boolean
  paused: boolean
}

export interface CoachPathOverview {
  counts: {
    coaches: number
    ready: number
    catchingUp: number
    catchingUpWithUnder18: number
    new: number
    ambassadorsWithNotReadyCoach: number
    under18WithNotReadyCoach: number
    activeGroupsNotReady: number
    bgNotRecorded: number
    bgPending: number
    bgNotClear: number
    waitingForCoach: number
    readyFeeDue: number
    waitingFinalCheck: number
    paused: number
  }
  /** All three steps done; only the final check (background check) is missing or pending. */
  waitingFinalCheck: { coachId: string; name: string; bgLabel: string }[]
  under18HostsBookable: number
  /** New ambassadors who did their part and wait for a Ready coach (nobody is placed automatically). */
  waiting: { id: string; name: string; under18: boolean; role: string; since: string }[]
  callsWithNotReadyHost: { id: string; when: string; hostName: string; prospectFirst: string }[]
  rows: CoachPathRow[]
}

/** Everything /admin/coach-path shows. Active coach logins only. */
export async function loadCoachPathOverview(now = new Date()): Promise<CoachPathOverview> {
  const coaches = await prisma.coachProfile.findMany({
    where: { user: { status: 'ACTIVE' } },
    select: {
      id: true, firstName: true, lastName: true, coachStatus: true, userId: true,
      coachPath: true,
      ambassadors: { select: AGE },
      _count: { select: { ambassadorGroups: { where: { isActive: true } } } },
    },
  })
  const feeOpen = await openFeeUserIds(coaches.map((c) => c.userId))
  const finalCheck: CoachPathOverview['waitingFinalCheck'] = []
  const rows: CoachPathRow[] = coaches.map((c) => {
    const facts: CoachPathFacts = c.coachPath ? { ...c.coachPath } : EMPTY_PATH
    const ready = !!c.coachPath?.readyAt && readyNow(facts) && !c.coachPath?.pausedAt
    const state = coachState({ ready, legacyActive: c.coachStatus === 'ACTIVE_COACH', ambassadors: c.ambassadors.length, activeGroups: c._count.ambassadorGroups })
    const feeDue = ready && feeOpen.has(c.userId)
    if (waitingForFinalCheck(facts)) finalCheck.push({ coachId: c.id, name: `${c.firstName} ${c.lastName}`.trim(), bgLabel: facts.bgStatus === 'PENDING' ? 'Pending' : 'Not recorded yet' })
    return {
      coachId: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      state,
      stateLabel: c.coachPath?.pausedAt ? PAUSED_LABEL : feeDue ? READY_FEE_DUE : STATE_LABEL[state],
      feeDue,
      paused: !!c.coachPath?.pausedAt,
      ambassadors: c.ambassadors.length,
      under18: c.ambassadors.filter((a) => isMinor({ ...a, userId: '' }, now)).length,
      activeGroups: c._count.ambassadorGroups,
      bgLabel: facts.bgStatus === 'NOT_RECORDED' ? 'Background check: not recorded' : `Background check: ${BG_LABEL[facts.bgStatus].toLowerCase()}`,
      stillToDo: stillToDo(facts),
    }
  })
  const notReady = rows.filter((r) => r.state !== 'READY')
  const bg = (s: BgStatus) => coaches.filter((c) => (c.coachPath?.bgStatus ?? 'NOT_RECORDED') === s).length

  // Prospects who finished the journey and wait for a Ready coach (ambassador roles, terms accepted, no login).
  // Same rule as waitingForCoach() in get-involved/core.ts: free and terms accepted, or paid.
  // (A paid role sits in PAYMENT_PENDING until paid, so ORIENTATION_COMPLETED here means free.)
  const waitingRows = await prisma.prospect.findMany({
    where: { journeyRole: { in: ['AMBASSADOR', 'YOUTH_AMBASSADOR'] }, userId: null, roleTermsAcceptedAt: { not: null }, status: { in: ['ORIENTATION_COMPLETED', 'PAYMENT_COMPLETED'] } },
    orderBy: { roleTermsAcceptedAt: 'asc' },
    take: 200,
    select: { id: true, firstName: true, lastName: true, ageRange: true, journeyRole: true, roleTermsAcceptedAt: true },
  })
  const waitingForCoach = waitingRows.length
  const under18HostsBookable = await prisma.discoveryHost.count({
    where: { active: true, ageRanges: { has: 'UNDER_18' }, availability: { some: {} }, user: { status: 'ACTIVE', ...UNDER18_HOST_USER_WHERE } },
  })
  const calls = await prisma.discoveryCall.findMany({
    where: { status: 'BOOKED', startsAt: { gte: now }, prospect: { ageRange: 'UNDER_18' }, host: { NOT: UNDER18_HOST_USER_WHERE } },
    orderBy: { startsAt: 'asc' },
    take: 100,
    select: { id: true, startsAt: true, prospect: { select: { firstName: true } }, host: { select: { email: true, coachProfile: { select: { firstName: true, lastName: true } } } } },
  })
  return {
    counts: {
      coaches: rows.length,
      ready: rows.filter((r) => r.state === 'READY').length,
      catchingUp: rows.filter((r) => r.state === 'CATCHING_UP').length,
      catchingUpWithUnder18: rows.filter((r) => r.state === 'CATCHING_UP' && r.under18 > 0).length,
      new: rows.filter((r) => r.state === 'NEW').length,
      ambassadorsWithNotReadyCoach: notReady.reduce((n, r) => n + r.ambassadors, 0),
      under18WithNotReadyCoach: notReady.reduce((n, r) => n + r.under18, 0),
      activeGroupsNotReady: notReady.reduce((n, r) => n + r.activeGroups, 0),
      bgNotRecorded: bg('NOT_RECORDED'),
      bgPending: bg('PENDING'),
      bgNotClear: bg('NOT_CLEAR'),
      waitingForCoach,
      readyFeeDue: rows.filter((r) => r.feeDue).length,
      waitingFinalCheck: finalCheck.length,
      paused: rows.filter((r) => r.paused).length,
    },
    waitingFinalCheck: finalCheck.sort((a, b) => a.name.localeCompare(b.name)),
    under18HostsBookable,
    waiting: waitingRows.map((w) => ({ id: w.id, name: `${w.firstName} ${w.lastName}`.trim(), under18: w.ageRange === 'UNDER_18', role: w.journeyRole === 'YOUTH_AMBASSADOR' ? 'Youth ambassador' : 'Ambassador', since: w.roleTermsAcceptedAt!.toISOString() })),
    callsWithNotReadyHost: calls.map((c) => ({
      id: c.id,
      when: c.startsAt.toISOString(),
      hostName: c.host?.coachProfile ? `${c.host.coachProfile.firstName} ${c.host.coachProfile.lastName}`.trim() : c.host?.email ?? 'Unknown',
      prospectFirst: c.prospect?.firstName ?? '',
    })),
    rows: sortForAdmin(rows),
  }
}

/**
 * Release 2: the old coach checklist, as counts only (no names). Every step, including inactive ones, with how
 * many coaches are at each status. Nothing here is used for Ready any more; rows are kept, never deleted.
 */
export interface EarlierStepCount { id: string; label: string; isActive: boolean; approved: number; submitted: number; inProgress: number; notStarted: number }
export async function loadEarlierChecklistCounts(): Promise<EarlierStepCount[]> {
  const [tasks, groups] = await Promise.all([
    prisma.onboardingTask.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }], select: { id: true, label: true, isActive: true } }),
    prisma.coachOnboardingProgress.groupBy({ by: ['taskId', 'status'], _count: { _all: true } }),
  ])
  const n = (taskId: string, status: string) => groups.find((g) => g.taskId === taskId && g.status === status)?._count._all ?? 0
  return tasks.map((t) => ({ ...t, approved: n(t.id, 'APPROVED'), submitted: n(t.id, 'SUBMITTED'), inProgress: n(t.id, 'IN_PROGRESS'), notStarted: n(t.id, 'NOT_STARTED') }))
}

/** Courses an admin can choose as Coach Ready (any status; the coach's box opens only once it is published). */
export async function loadCourseChoices(): Promise<{ id: string; title: string; status: string; forCoaches: boolean }[]> {
  const rows = await prisma.lMSCourse.findMany({ where: { status: { not: 'ARCHIVED' } }, orderBy: { title: 'asc' }, select: { id: true, title: true, status: true, allowedRoles: true } })
  return rows.map((r) => ({ id: r.id, title: r.title, status: r.status, forCoaches: r.allowedRoles.includes('COACH') }))
}
