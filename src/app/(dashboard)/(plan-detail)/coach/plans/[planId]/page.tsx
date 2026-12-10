import { OverviewPage } from '@/components/event-plans/overview-page'

export const dynamic = 'force-dynamic'

export default function PlanOverviewPage({ params }: { params: { planId: string } }) {
  return <OverviewPage role="COACH" planId={params.planId} />
}
