import { DebriefPrintPage } from '@/components/event-plans/debrief-print'

export const dynamic = 'force-dynamic'

export default function AdminPlanDebriefPrintPage({ params }: { params: { planId: string } }) {
  return <DebriefPrintPage planId={params.planId} role="ADMIN" />
}
