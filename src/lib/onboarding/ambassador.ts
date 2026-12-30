import { RELEASE_C_ON } from '@/lib/release-c-switch'
import { checklistView } from '@/lib/ambassador-checklist/server'
import { allDone } from '@/lib/ambassador-checklist/core'
import { prisma } from '@/lib/prisma'
import { countOnboarding, mergeOnboarding } from './ambassador-core'

/** The ambassador's onboarding steps: every active config task, with their progress where they have it. */
export async function loadAmbassadorOnboarding(ambassadorId: string) {
  const [tasks, rows] = await Promise.all([
    prisma.ambassadorOnboardingTask.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
    // Never adminNotes: this feeds the ambassador's own checklist.
    prisma.ambassadorOnboardingProgress.findMany({ where: { ambassadorId }, select: { id: true, taskId: true, status: true, notes: true, completedAt: true } }),
  ])
  return { steps: mergeOnboarding(tasks, rows), counts: countOnboarding(tasks, rows) }
}

/** Two counts, for the menu: has this ambassador had every required step approved? */
export async function ambassadorOnboardingDone(ambassadorId: string): Promise<boolean> {
  // Release C: the three steps (worked out for display, no writes).
  if (RELEASE_C_ON) {
    const v = await checklistView(ambassadorId)
    return !!v && allDone(v.facts)
  }
  const [required, approved] = await Promise.all([
    prisma.ambassadorOnboardingTask.count({ where: { isActive: true, isRequired: true } }),
    prisma.ambassadorOnboardingProgress.count({
      where: { ambassadorId, status: 'APPROVED', task: { isActive: true, isRequired: true } },
    }),
  ])
  return approved >= required
}
