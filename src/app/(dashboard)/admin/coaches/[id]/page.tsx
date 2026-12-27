import { redirect, notFound } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { CoachDetail } from './coach-detail'
import { loadCoachPathCard } from '@/lib/coach-path/admin-data'
import { CoachPathCard } from '@/components/coach-path/coach-path-card'

async function getCoach(coachId: string) {
  return prisma.coachProfile.findUnique({
    where: { id: coachId },
    include: {
      // Never select the whole User row here: CoachDetail is a client
      // component, so every field fetched is serialized into the page HTML.
      // Only email and status are actually used.
      user: { select: { id: true, email: true, status: true } },
      recruiter: { select: { id: true, firstName: true, lastName: true } },
      recruitedCoaches: { select: { id: true, firstName: true, lastName: true } },
      ambassadors: { select: { id: true, firstName: true, lastName: true, status: true, email: true } },
      onboardingProgress: {
        include: { task: true },
      },
      quizResults: {
        include: { course: { select: { id: true, name: true } } },
      },
    },
  })
}

// Earlier checklist (read-only since the coach path): every step this coach has a row for, plus the active ones.
async function getOnboardingTasks(coachId: string) {
  return prisma.onboardingTask.findMany({
    where: { OR: [{ isActive: true }, { progress: { some: { coachId } } }] },
    orderBy: { sortOrder: 'asc' },
  })
}

export default async function CoachPage({
  params,
}: {
  params: { id: string }
}) {
  const session = await auth()

  if (!session || session.user.role !== 'ADMIN') {
    redirect('/login')
  }

  const [coach, tasks, path] = await Promise.all([
    getCoach(params.id),
    getOnboardingTasks(params.id),
    loadCoachPathCard(params.id),
  ])

  if (!coach) {
    notFound()
  }

  return (
    <CoachDetail
      coach={coach}
      onboardingTasks={tasks}
      pathLabel={path?.stateLabel ?? null}
      pathCard={path ? <CoachPathCard d={path} readOnly={!!session.user.isImpersonating} /> : null}
    />
  )
}
