import { CheckInPage } from '@/components/event-plans/check-in-page'

export const dynamic = 'force-dynamic'

export default function PlanCheckInPage({ params }: { params: { planId: string } }) {
  return <CheckInPage role="AMBASSADOR" planId={params.planId} />
}
