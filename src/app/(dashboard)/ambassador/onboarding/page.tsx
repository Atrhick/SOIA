import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadAmbassadorOnboarding } from '@/lib/onboarding/ambassador'
import { learnerVisibleNote } from '@/lib/onboarding/ambassador-core'
import { AmbassadorOnboardingClient } from './onboarding-client'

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
