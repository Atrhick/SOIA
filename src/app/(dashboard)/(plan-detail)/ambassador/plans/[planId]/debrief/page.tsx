import { DebriefPage } from '@/components/event-plans/debrief-page'

export const dynamic = 'force-dynamic'

export default function AmbassadorPlanDebriefPage({ params }: { params: { planId: string } }) {
  return <DebriefPage planId={params.planId} role="AMBASSADOR" />
}
