import { DebriefPrintPage } from '@/components/event-plans/debrief-print'

export const dynamic = 'force-dynamic'

export default function AmbassadorPlanDebriefPrintPage({ params }: { params: { planId: string } }) {
  return <DebriefPrintPage planId={params.planId} role="AMBASSADOR" />
}
