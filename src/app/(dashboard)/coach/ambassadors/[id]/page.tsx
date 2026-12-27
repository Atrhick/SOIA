import { redirect, notFound } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { AmbassadorDetail } from './ambassador-detail'
import { pausedRefusalFor } from '@/lib/coach-path/paused'
import { CONTACT_HIDDEN_LINE, withoutContact } from '@/lib/coach-path/contact-hidden'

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
  return <AmbassadorDetail ambassador={ambassador} />
}
