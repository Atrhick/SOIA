import { PeoplePage } from '@/components/event-plans/people-page'

export const dynamic = 'force-dynamic'

export default function AmbassadorPlanPeoplePage({ params }: { params: { planId: string } }) {
  return <PeoplePage planId={params.planId} role="AMBASSADOR" />
}
