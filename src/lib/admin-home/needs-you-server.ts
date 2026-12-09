// Admin home "Needs you": the counts. Server only (not 'use server', so nothing here is a public endpoint).
// Count queries only, all in parallel.
import prisma from '@/lib/prisma'
import { TASK_ZONE_FALLBACK, todayIn } from '@/lib/tasks/core'
import {
  callsNeedOutcomeWhere,
  journeyPaymentsWaitingWhere,
  overdueTasksWhere,
  programPagesOurMoveWhere,
  programPagesStalledWhere,
  supportUnassignedWhere,
  supportWaitingOnTeamWhere,
  type NeedsYouCounts,
} from './needs-you'

export async function getNeedsYouCounts(now = new Date()): Promise<NeedsYouCounts> {
  const [
    programPagesOurMove,
    programPagesStalled,
    supportUnassigned,
    supportWaitingOnTeam,
    callsNeedOutcome,
    pendingAmbassadors,
    overdueTasks,
    paymentsWaiting,
  ] = await Promise.all([
    prisma.coachProgram.count({ where: programPagesOurMoveWhere }),
    prisma.coachProgram.count({ where: programPagesStalledWhere }),
    prisma.supportMessage.count({ where: supportUnassignedWhere }),
    prisma.supportMessage.count({ where: supportWaitingOnTeamWhere }),
    prisma.discoveryCall.count({ where: callsNeedOutcomeWhere(now) }),
    prisma.ambassador.count({ where: { status: 'PENDING' } }),
    prisma.task.count({ where: overdueTasksWhere(todayIn(TASK_ZONE_FALLBACK, now)) }),
    prisma.prospectPayment.count({ where: journeyPaymentsWaitingWhere }),
  ])
  return {
    programPagesOurMove,
    programPagesStalled,
    supportUnassigned,
    supportWaitingOnTeam,
    callsNeedOutcome,
    pendingAmbassadors,
    overdueTasks,
    paymentsWaiting,
  }
}
