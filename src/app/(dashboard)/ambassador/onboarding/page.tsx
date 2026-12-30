import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadAmbassadorOnboarding } from '@/lib/onboarding/ambassador'
import { learnerVisibleNote } from '@/lib/onboarding/ambassador-core'
import { AmbassadorOnboardingClient } from './onboarding-client'
import { RELEASE_C_ON } from '@/lib/release-c-switch'
import { loadAmbassadorSteps } from '@/lib/ambassador-checklist/ambassador-view'
import { ChecklistList } from '@/components/ambassador-checklist/steps'

export default async function AmbassadorOnboardingPage() {
  const session = await auth()

  if (!session || session.user.role !== 'AMBASSADOR') {
    redirect('/login')
  }

  const ambassador = await prisma.ambassador.findUnique({
    where: { userId: session.user.id },
    select: { id: true },
  })

  if (!ambassador) {
    redirect('/login')
  }

  // Release C: the three steps, each shown once (the ambassador's own checklist saves them first).
  if (RELEASE_C_ON) {
    const s = await loadAmbassadorSteps(ambassador.id, { save: true })
    if (s) return <ChecklistList s={s} />
  }

  // Every step in the onboarding config, like the coach checklist and the admin count;
  // a step with no progress row yet is "Not started".
  const { steps, counts } = await loadAmbassadorOnboarding(ambassador.id)

  const serializedProgress = steps.map(({ task, row, status }) => ({
    id: row?.id ?? task.id,
    status,
    notes: learnerVisibleNote(task.type, row?.notes),
    completedAt: row?.completedAt?.toISOString() || null,
    task: {
      id: task.id,
      label: task.label,
      description: task.description,
      type: task.type,
      isRequired: task.isRequired,
      sortOrder: task.sortOrder,
    },
  }))

  const progressPercentage = counts.required > 0 ? Math.round((counts.approved / counts.required) * 100) : 0

  return (
    <AmbassadorOnboardingClient
      progress={serializedProgress}
      progressPercentage={progressPercentage}
      completedCount={counts.approved}
      requiredCount={counts.required}
    />
  )
}
