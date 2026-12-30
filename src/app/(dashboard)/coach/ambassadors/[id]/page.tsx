import { redirect, notFound } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { AmbassadorDetail } from './ambassador-detail'
import { pausedRefusalFor } from '@/lib/coach-path/paused'
import { CONTACT_HIDDEN_LINE, withoutContact } from '@/lib/coach-path/contact-hidden'
import { RELEASE_C_ON } from '@/lib/release-c-switch'
import { checklistView } from '@/lib/ambassador-checklist/server'
import { CoachChecklistCard } from '@/components/ambassador-checklist/coach-card'

async function getAmbassador(userId: string, ambassadorId: string) {
  const coachProfile = await prisma.coachProfile.findUnique({
    where: { userId },
  })

  if (!coachProfile) return null

  return prisma.ambassador.findFirst({
    where: {
      id: ambassadorId,
      coachId: coachProfile.id,
    },
  })
}

export default async function AmbassadorPage({
  params,
}: {
  params: { id: string }
}) {
  const session = await auth()

  if (!session || session.user.role !== 'COACH') {
    redirect('/login')
  }

  const ambassador = await getAmbassador(session.user.id, params.id)

  if (!ambassador) {
    notFound()
  }

  // Pause (Release 3): no contact details for the young person or their parent, not even in the page data.
  if (await pausedRefusalFor(session.user)) {
    return <AmbassadorDetail ambassador={withoutContact(ambassador)} contactHiddenLine={CONTACT_HIDDEN_LINE} />
  }
  // Release C: their three steps, worked out for display (no writes), with "We've talked".
  const view = RELEASE_C_ON ? await checklistView(ambassador.id) : null
  if (!view) return <AmbassadorDetail ambassador={ambassador} />
  return (
    <div className="space-y-6">
      <CoachChecklistCard ambassadorId={ambassador.id} userId={ambassador.userId} firstName={ambassador.firstName} status={ambassador.status} view={view} canPress={!session.user.isImpersonating} />
      <AmbassadorDetail ambassador={ambassador} />
    </div>
  )
}
