/**
 * Admin home "Needs you" list: what is waiting on the admin team, as counts with a link each.
 * PURE (tested in needs-you.test.ts): the `where` objects and the row wording. The counting is in
 * needs-you-server.ts.
 */
import { TEAM_QUEUE_PATH } from '@/lib/program-info/paths'
import { dueFilterWhere } from '@/lib/tasks/core'

/**
 * Program pages in the team queue's "Our move" chip, as a count `where` on CoachProgram.
 * Mirrors teamView() in program-info/stage.ts: With the team, Changes asked for, a Question stage with no
 * open question, or Ready to check with no version sent.
 */
export const programPagesOurMoveWhere = {
  OR: [
    { infoStage: 'WITH_TEAM' as const },
    { infoStage: 'CHANGES_ASKED' as const },
    { infoStage: 'QUESTION_OPEN' as const, infoQuestions: { none: { answeredAt: null } } },
    { infoStage: 'READY_TO_CHECK' as const, pageVersions: { none: { status: 'SENT' as const } } },
  ],
}

/**
 * Program pages in the queue's "Stalled" chip: marked stalled (day 10 with no move from the owner) while the
 * owner is still the one who has to act (coachMustAct in stage.ts).
 */
export const programPagesStalledWhere = {
  infoStalledAt: { not: null },
  OR: [
    { infoStage: 'ANSWERING' as const, OR: [{ infoAnswersEditedAt: { not: null } }, { infoAnswersSentAt: { not: null } }] },
    { infoStage: 'QUESTION_OPEN' as const, infoQuestions: { some: { answeredAt: null } } },
    { infoStage: 'READY_TO_CHECK' as const, pageVersions: { some: { status: 'SENT' as const } } },
  ],
}

/** Support messages nobody has picked up (the inbox's "New" filter). */
export const supportUnassignedWhere = { status: 'NEW' as const, assignedToId: null }
/** Support messages someone on the team has, waiting on the team's reply. */
export const supportWaitingOnTeamWhere = { status: 'ASSIGNED' as const }

/** Discovery calls whose start time has passed and still have no outcome (the calls page's "Needs an outcome"). */
export const callsNeedOutcomeWhere = (now: Date) => ({ status: 'BOOKED' as const, startsAt: { lte: now } })

/** Open, not archived tasks due before `today` (yyyy-MM-dd). */
export const overdueTasksWhere = (today: string) => ({ archivedAt: null, ...dueFilterWhere('overdue', today) })

/** Get Involved payments still waiting (the "Waiting for payment" list on /admin/journey-payments). */
export const journeyPaymentsWaitingWhere = {
  journeyRole: { not: null },
  prospect: { journeyToken: { not: null } },
  status: { in: ['PENDING' as const, 'PROCESSING' as const] },
}

export interface NeedsYouCounts {
  programPagesOurMove: number
  programPagesStalled: number
  supportUnassigned: number
  supportWaitingOnTeam: number
  callsNeedOutcome: number
  pendingAmbassadors: number
  overdueTasks: number
  paymentsWaiting: number
}

export interface NeedsYouRow {
  key: keyof NeedsYouCounts
  count: number
  /** The line without the number: "program pages waiting on the team". */
  label: string
  /** The whole line, count included: "3 program pages waiting on the team". The link's accessible name. */
  text: string
  href: string
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** Rows in order of urgency, only those with a count above 0. */
export function needsYouRows(c: NeedsYouCounts): NeedsYouRow[] {
  const rows: Omit<NeedsYouRow, 'text'>[] = [
    {
      key: 'supportUnassigned',
      count: c.supportUnassigned,
      label: `support ${plural(c.supportUnassigned, 'message', 'messages')} nobody has picked up`,
      href: '/admin/support?filter=new',
    },
    {
      key: 'supportWaitingOnTeam',
      count: c.supportWaitingOnTeam,
      label: `support ${plural(c.supportWaitingOnTeam, 'message', 'messages')} waiting on a team reply`,
      href: '/admin/support?filter=open',
    },
    {
      key: 'callsNeedOutcome',
      count: c.callsNeedOutcome,
      label: `discovery ${plural(c.callsNeedOutcome, 'call', 'calls')} with no outcome recorded`,
      href: '/admin/discovery-calls?who=all',
    },
    {
      key: 'programPagesOurMove',
      count: c.programPagesOurMove,
      label: `program ${plural(c.programPagesOurMove, 'page', 'pages')} waiting on the team`,
      href: `${TEAM_QUEUE_PATH}?show=our-move`,
    },
    {
      key: 'programPagesStalled',
      count: c.programPagesStalled,
      label: `program ${plural(c.programPagesStalled, 'page', 'pages')} stalled (owner quiet 10+ days)`,
      href: `${TEAM_QUEUE_PATH}?show=stalled`,
    },
    {
      key: 'pendingAmbassadors',
      count: c.pendingAmbassadors,
      label: `${plural(c.pendingAmbassadors, 'ambassador', 'ambassadors')} waiting for review`,
      href: '/admin/ambassadors?filter=PENDING',
    },
    {
      key: 'paymentsWaiting',
      count: c.paymentsWaiting,
      label: `Get Involved ${plural(c.paymentsWaiting, 'payment', 'payments')} waiting`,
      href: '/admin/journey-payments',
    },
    {
      key: 'overdueTasks',
      count: c.overdueTasks,
      label: `overdue ${plural(c.overdueTasks, 'task', 'tasks')}`,
      href: '/admin/tasks?due=overdue',
    },
  ]
  return rows.filter((r) => r.count > 0).map((r) => ({ ...r, text: `${r.count} ${r.label}` }))
}
